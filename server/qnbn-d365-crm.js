// QNBN's clients as a full CRM record in Dynamics 365: the account carries the company (legal name, industry, ownership,
// listing, size, head office and billing address) from server/qnbn-profiles.js, the relationship (tier, account manager,
// client since, escalation matrix) and the live figures (framework agreement and its term, monthly recurring charges,
// services, latest order, open tickets and complaints, balances, availability, reviews); contacts carry their role,
// department, escalation level and how to reach them. Also what the CRM gains around them: a support entitlement per
// client for its agreement term, QNBN's product catalogue and price list, and the activities on each account's timeline
// (service reviews, account calls, renewal and collection tasks, the account plan). Shared by scripts/qnbn-d365.js
// (schema and history) and server/qnbn-dynamics.js (the figures kept current while the app runs).
import { odataString } from "./dataverse.js";
import { CLIENT_REACH, CLIENTS, DAY, dohaDay, hash, PRODUCTS, reachColumns, round, SLA_PROFILES } from "./qnbn-data.js";
import { accountManagerOf, agreementStatus, agreementTerm, complaintOpen, invoiceState, personOf } from "./qnbn-commercial.js";
import { accountBody, accountRef, col, contactBody, QNBN_ACCOUNT } from "./qnbn-d365-schema.js";
import { CONTACT_ROLES, contactProfile, ESCALATION_LEVELS, INDUSTRIES, OWNERSHIP_CODE, profileOf, TIERS } from "./qnbn-profiles.js";

const V = (i) => 736400000 + i;
const options = (list) => Object.fromEntries(list.map((item, i) => [item, { value: V(i), label: item }]));
export const CRM_CHOICES = { tier: options(TIERS), contactRole: options(CONTACT_ROLES), escalation: options(ESCALATION_LEVELS) };
// Dynamics 365's account industry list ends at 33; QNBN's industries are added after it, in the publisher's range.
export const INDUSTRY_OPTIONS = INDUSTRIES.map((label, i) => ({ value: 736400100 + i, label }));
const INDUSTRY_CODE = Object.fromEntries(INDUSTRY_OPTIONS.map((o) => [o.label, o.value]));

export const ACCOUNT_360_COLUMNS = [
  col("qnbn_LegalName", "String", "Legal name", { maxLength: 200 }),
  col("qnbn_Tier", "Picklist", "Client tier", { options: CRM_CHOICES.tier }),
  col("qnbn_AccountManager", "String", "QNBN account manager", { maxLength: 120 }),
  // Years as text: a whole-number column shows 2014 as "2,014".
  col("qnbn_ClientSinceYear", "String", "Client since", { maxLength: 4 }),
  col("qnbn_FoundedYear", "String", "Founded", { maxLength: 4 }),
  col("qnbn_Ownership", "String", "Ownership", { maxLength: 150 }),
  col("qnbn_Group", "String", "Group", { maxLength: 200 }),
  col("qnbn_GroupHeadquarters", "String", "Group headquarters", { maxLength: 150 }),
  col("qnbn_RevenueYear", "String", "Revenue basis", { maxLength: 100 }),
  col("qnbn_Licence", "String", "Licence or regulatory status", { maxLength: 300 }),
  col("qnbn_Languages", "String", "Languages", { maxLength: 60 }),
  col("qnbn_Msfa", "String", "Framework agreement", { maxLength: 40 }),
  col("qnbn_ContractStatus", "String", "Contract status", { maxLength: 60 }),
  col("qnbn_ContractStart", "Date", "Contract commenced"),
  col("qnbn_TermStart", "Date", "Current term started"),
  col("qnbn_ContractEnd", "Date", "Current term ends"),
  col("qnbn_RenewalNoticeBy", "Date", "Renewal notice by"),
  col("qnbn_Renewals", "Integer", "Renewals so far"),
  col("qnbn_MonthlyRecurring", "Money", "Monthly recurring charges"),
  col("qnbn_AnnualValue", "Money", "Annual contract value"),
  col("qnbn_ActiveServices", "Integer", "Active services"),
  col("qnbn_PendingServices", "Integer", "Services being delivered"),
  col("qnbn_OpenOrders", "Integer", "Open orders"),
  col("qnbn_LastOrderNumber", "String", "Latest order", { maxLength: 30 }),
  col("qnbn_LastOrderOn", "Date", "Latest order placed on"),
  col("qnbn_OpenTickets", "Integer", "Open trouble tickets"),
  col("qnbn_OpenComplaints", "Integer", "Open complaints"),
  col("qnbn_Outstanding", "Money", "Outstanding balance"),
  col("qnbn_Overdue", "Money", "Overdue balance"),
  col("qnbn_Availability", "Decimal", "Availability, last 30 days (%)"),
  col("qnbn_LastReviewOn", "Date", "Last service review"),
  col("qnbn_NextReviewOn", "Date", "Next service review"),
  col("qnbn_Products", "String", "Products in service", { maxLength: 300 }),
  col("qnbn_Sites", "Memo", "Sites served", { maxLength: 2000 }),
  col("qnbn_BillingCycle", "String", "Billing cycle", { maxLength: 200 }),
  col("qnbn_InvoiceDelivery", "String", "Invoice delivery", { maxLength: 200 }),
  col("qnbn_PoRequired", "Boolean", "Purchase order required"),
  col("qnbn_EscalationMatrix", "Memo", "Escalation matrix", { maxLength: 2000 }),
  col("qnbn_KpisUpdatedOn", "DateTime", "Figures updated on"),
];
/** Columns an earlier version added and setup removes (replaced by the ones above). */
export const RETIRED_ACCOUNT_COLUMNS = ["qnbn_clientsince", "qnbn_founded"];
export const CONTACT_360_COLUMNS = [
  col("qnbn_ContactRole", "Picklist", "QNBN contact role", { options: CRM_CHOICES.contactRole }),
  col("qnbn_EscalationLevel", "Picklist", "Escalation level", { options: CRM_CHOICES.escalation }),
  col("qnbn_PortalUser", "Boolean", "TT Web portal user"),
  col("qnbn_AuthorisedSignatory", "Boolean", "Authorised signatory"),
  col("qnbn_Language", "String", "Preferred language", { maxLength: 60 }),
];

const CLIENT = Object.fromEntries(CLIENTS.map((c) => [c.id, c]));
const day = (ms) => (typeof ms === "number" && Number.isFinite(ms) ? dohaDay(ms) : null);
const iso = (ms) => (typeof ms === "number" && Number.isFinite(ms) ? new Date(ms).toISOString() : null);
const clip = (text, max) => (text == null ? null : String(text).slice(0, max));
const qar = (n) => `QAR ${Math.round(Number(n) || 0).toLocaleString("en-US")}`;
const dateText = (ms) => (ms == null ? null : new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Qatar" }));

/** A client's services' availability over [from, to) in percent: the outage time of every service a fault took down. */
function availability(services, tickets, from, to, now) {
  const ids = new Set(services.map((s) => s.id));
  let outage = 0;
  for (const t of tickets) {
    if (!t.outage || t.excused || t.openedAt >= to) continue;
    const end = t.restoredAt ?? now;
    if (end <= from) continue;
    const hit = (t.services ?? [t.service]).filter((id) => ids.has(id)).length;
    if (hit) outage += hit * (Math.min(end, to) - Math.max(t.openedAt, from));
  }
  const total = services.length * (to - from);
  return total ? round(100 - (outage / total) * 100, 3) : 100;
}

/**
 * The orders that delivered a client's most recent services before the operational history (the 90 days the records
 * hold): completed, handed over on the day the service went live, one per service. The CRM keeps them so every client's
 * account has its order history; numbered SO-<year>-<1000 to 3699> (each client its own block of 60, the number within
 * it from the service), apart from the live orders (SO-<year>-4xxx).
 */
export function deliveryOrders(c, d, { siteName = (id) => id, limit = 3 } = {}) {
  const ordered = new Set((d.orders ?? []).map((o) => o.service).filter(Boolean));
  const services = (d.services ?? []).filter((s) => s.client === c.id && s.activatedOn && !ordered.has(s.id)).sort((a, b) => b.activatedOn - a.activatedOn || (a.id < b.id ? -1 : 1)).slice(0, limit);
  const block = 1000 + Math.max(0, CLIENTS.findIndex((x) => x.id === c.id)) * 60;
  const taken = new Set();
  return services
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((s) => {
      const orderedAt = s.activatedOn - 16 * DAY;
      const yy = dohaDay(orderedAt).slice(2, 4);
      let n = block + (hash(`delivery:${s.id}`) % 60);
      while (taken.has(`${yy}-${n}`)) n = n >= block + 59 ? block : n + 1;
      taken.add(`${yy}-${n}`);
      const product = PRODUCTS[s.product];
      return {
        id: `SO-${yy}-${n}`,
        client: c.id,
        service: s.id,
        product: s.product,
        title: `${c.short} · ${siteName(s.aEnd)} ↔ ${siteName(s.bEnd)} (${s.product})`,
        aEnd: s.aEnd,
        bEnd: s.bEnd,
        distanceKm: s.distanceKm ?? null,
        connections: 1,
        mrc: s.mrc ?? 0,
        nrc: s.nrc ?? product?.nrc ?? 0,
        quoteQar: round((s.mrc ?? 0) * 12 + (s.nrc ?? product?.nrc ?? 0), 2),
        region: s.region ?? null,
        channel: ["Email", "Account manager", "TT Web portal"][hash(`channel:${s.id}`) % 3],
        status: "completed",
        stage: "Handover",
        orderedAt,
        committedAt: s.activatedOn,
        rfsAt: s.activatedOn,
        rfsBuilding: false,
        targetDays: 10,
        supplyDays: 10,
        delayDays: 0,
        compensationDays: 0,
        onTime: true,
        atRisk: false,
        history: true,
      };
    })
    .sort((a, b) => b.orderedAt - a.orderedAt);
}

/**
 * A client's figures from QNBN's records `d` (services, orders, tickets, complaints, invoices, agreements, reviews) at
 * `now`: what Dynamics 365 shows on the account. The app passes its live records; the seed script the generated history.
 */
export function accountFigures(c, d, now = Date.now(), { siteName = (id) => id } = {}) {
  const mine = (d.services ?? []).filter((s) => s.client === c.id);
  const active = mine.filter((s) => s.status === "active");
  const orders = [...(d.orders ?? []).filter((o) => o.client === c.id && (o.orderedAt ?? 0) <= now), ...deliveryOrders(c, d, { siteName })].sort((a, b) => b.orderedAt - a.orderedAt);
  const owed = (d.invoices ?? []).filter((i) => i.client === c.id && i.issuedAt <= now).map((i) => ({ id: i.id, ...invoiceState(i, now) }));
  const msfa = (d.agreements ?? []).find((a) => a.client === c.id && a.type === "msfa");
  const term = msfa?.commencedAt ? agreementTerm(msfa, now) : null;
  const reviews = (d.reviews ?? []).filter((r) => r.client === c.id);
  const held = reviews.filter((r) => r.heldAt <= now).sort((a, b) => b.heldAt - a.heldAt);
  const next = reviews.filter((r) => r.heldAt > now).sort((a, b) => a.heldAt - b.heldAt)[0] ?? null;
  const counts = {};
  for (const s of active) counts[s.product] = (counts[s.product] ?? 0) + 1;
  const mrc = round(active.reduce((sum, s) => sum + (s.mrc ?? 0), 0), 2);
  const tickets = (d.tickets ?? []).filter((t) => t.client === c.id || t.clientIds?.includes?.(c.id));
  return {
    services: active.length,
    pending: mine.filter((s) => s.status === "pending").length,
    mrcQar: mrc,
    annualQar: round(mrc * 12, 2),
    orders: orders.length,
    openOrders: orders.filter((o) => o.status === "open").length,
    lastOrder: orders[0] ? { id: orders[0].id, at: orders[0].orderedAt, title: orders[0].title, stage: orders[0].stage, status: orders[0].status } : null,
    openOrderList: orders.filter((o) => o.status === "open").slice(0, 5).map((o) => ({ id: o.id, title: o.title, stage: o.stage, committedAt: o.committedAt, atRisk: Boolean(o.atRisk) })),
    openTickets: tickets.filter((t) => t.client === c.id && t.status === "open").length,
    p1Recent: tickets.filter((t) => t.client === c.id && t.priority === "P1" && t.openedAt > now - 30 * DAY && t.openedAt <= now).sort((a, b) => b.openedAt - a.openedAt).slice(0, 2).map((t) => ({ id: t.id, title: t.title, openedAt: t.openedAt, restoredAt: t.restoredAt ?? null })),
    openComplaints: (d.complaints ?? []).filter((x) => x.client === c.id && x.openedAt <= now && complaintOpen(x, now)).length,
    outstandingQar: round(owed.reduce((sum, x) => sum + x.balance, 0), 2),
    overdueQar: round(owed.filter((x) => x.daysOverdue > 0).reduce((sum, x) => sum + x.balance, 0), 2),
    overdueInvoices: owed.filter((x) => x.daysOverdue > 0 && x.balance > 0).map((x) => x.id).slice(0, 4),
    msfa: msfa ? { id: msfa.id, status: agreementStatus(msfa, now), signedAt: msfa.signedAt ?? null, commencedAt: msfa.commencedAt, edition: msfa.edition ?? null, termStartAt: term?.termStartAt ?? null, termEndAt: term?.termEndAt ?? null, noticeByAt: term?.noticeByAt ?? null, renewals: term?.renewals ?? 0, families: msfa.families ?? [] } : null,
    lastReviewAt: held[0]?.heldAt ?? null,
    nextReviewAt: next?.heldAt ?? null,
    reviews: [...held.slice(0, 2), ...(next ? [next] : [])].map((r) => ({ id: r.id, period: r.period, cadence: r.cadence, heldAt: r.heldAt, csat: r.csat ?? null, actions: r.actions ?? [], forecast: r.forecast ?? null, held: r.heldAt <= now })),
    products: Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([p, n]) => `${p} × ${n}`).join(", "),
    sites: (c.sites ?? []).map((id) => siteName(id)).join("; "),
    availability30: availability(active, tickets, now - 30 * DAY, now, now),
  };
}

/** Who escalates to whom between QNBN and the client, by level. */
export function escalationMatrix(c, people = []) {
  const named = people.filter((p) => p.client === c.id).map((p) => ({ ...p, ...personOf(p) }));
  const primary = named.find((p) => p.primary) ?? named[0] ?? null;
  const ops = named.find((p) => /noc|duty|operations|network/i.test(p.role ?? "")) ?? primary;
  const mgmt = named.find((p) => p.kind === "commercial" || /head|manager|director/i.test(p.role ?? "")) ?? primary;
  const who = (p) => (p ? `${p.name}${p.role ? `, ${p.role}` : ""}` : "the client's named representative");
  const mgr = accountManagerOf(c);
  return [
    `Level 1, operations (24×7): QNBN NOC duty manager, through the TT Web portal, phone or the AI service desk <> ${who(ops)}`,
    `Level 2, management: QNBN Service Delivery Manager <> ${who(mgmt)}`,
    `Level 3, executive: ${mgr.name}, ${mgr.title}, with QNBN's Chief Operating Officer <> ${who(primary)}`,
  ].join("\n");
}

/** The account figures as Dynamics 365 columns (what the app refreshes while it runs). */
export function accountKpiBody(f, now = Date.now()) {
  return {
    qnbn_msfa: f.msfa?.id ?? null,
    qnbn_contractstatus: f.msfa?.status ?? null,
    qnbn_contractstart: day(f.msfa?.commencedAt),
    qnbn_termstart: day(f.msfa?.termStartAt),
    qnbn_contractend: day(f.msfa?.termEndAt),
    qnbn_renewalnoticeby: day(f.msfa?.noticeByAt),
    qnbn_renewals: f.msfa ? f.msfa.renewals : null,
    qnbn_monthlyrecurring: f.mrcQar,
    qnbn_annualvalue: f.annualQar,
    qnbn_activeservices: f.services,
    qnbn_pendingservices: f.pending,
    qnbn_openorders: f.openOrders,
    qnbn_lastordernumber: f.lastOrder?.id ?? null,
    qnbn_lastorderon: day(f.lastOrder?.at),
    qnbn_opentickets: f.openTickets,
    qnbn_opencomplaints: f.openComplaints,
    qnbn_outstanding: f.outstandingQar,
    qnbn_overdue: f.overdueQar,
    qnbn_availability: f.availability30 == null ? null : round(f.availability30, 2),
    qnbn_lastreviewon: day(f.lastReviewAt),
    qnbn_nextreviewon: day(f.nextReviewAt),
    qnbn_products: clip(f.products, 300) || null,
    // Three months of charges, rounded up to the next QAR 10,000 (never below QAR 50,000).
    creditlimit: Math.max(50_000, Math.ceil((f.mrcQar * 3) / 10_000) * 10_000),
    qnbn_kpisupdatedon: new Date(now).toISOString(),
  };
}

function describe(c, p, mgr) {
  const relation = c.id === QNBN_ACCOUNT.id ? "QNBN's own account: major incidents are recorded against it as parent cases, with one child case per client affected." : `QNBN client since ${c.since}: ${c.type}, ${c.sector}. ${SLA_PROFILES[c.sla]?.label ?? c.sla} SLA, ${p.tier.toLowerCase()} account managed by ${mgr.name} (${mgr.title}).`;
  const facts = [p.ownershipText, p.group, p.groupHeadquarters ? `Group headquarters: ${p.groupHeadquarters}` : null, p.founded ? `Founded ${p.founded}` : null, p.revenueQar ? `Revenue ${qar(p.revenueQar)}, ${p.revenueYear}` : null].filter(Boolean).join(". ");
  return clip([p.about, relation, facts ? `${facts}.` : null].filter(Boolean).join("\n\n"), 2000);
}

/**
 * The full account: QNBN's columns (accountBody), the company profile, head office and billing address, the relationship
 * and, when `f` (accountFigures) is given, the figures. `people`: the client's representatives (for the escalation matrix).
 */
export function account360Body(c, f = null, { people = [], currency = {}, priceList = null, now = Date.now() } = {}) {
  const p = profileOf(c.id, CLIENT[c.id]);
  if (!p) return accountBody(c);
  const own = c.id === QNBN_ACCOUNT.id;
  const mgr = accountManagerOf(c);
  const hq = p.headOffice;
  // Only what adds to the city: a street or district that is just "Doha" (or the municipality of the same name) is left out.
  const street = hq.line1 && hq.line1 !== hq.city ? hq.line1 : null;
  const district = hq.line2 && hq.line2 !== hq.city && hq.line2 !== street ? hq.line2 : null;
  return {
    ...accountBody(c),
    accountnumber: p.accountNumber,
    websiteurl: p.website,
    industrycode: INDUSTRY_CODE[p.industry] ?? null,
    sic: p.isic ? p.isic.replace(/^ISIC /, "") : null,
    ownershipcode: OWNERSHIP_CODE[p.ownership] ?? 4,
    customertypecode: own ? 12 : 3,
    accountcategorycode: p.tier === "Standard" ? 2 : 1,
    numberofemployees: p.employees,
    revenue: p.revenueQar,
    tickersymbol: p.ticker,
    stockexchange: p.exchange,
    address1_addresstypecode: 3,
    address1_name: clip(hq.name, 200),
    address1_line1: clip(street, 250),
    address1_line2: district,
    address1_city: hq.city,
    address1_stateorprovince: hq.region && hq.region !== hq.city ? hq.region : null,
    address1_postofficebox: hq.po,
    address1_country: "Qatar",
    address1_latitude: hq.lat,
    address1_longitude: hq.lon,
    preferredcontactmethodcode: 2,
    paymenttermscode: 1,
    description: describe(c, p, mgr),
    qnbn_legalname: p.legalName,
    qnbn_tier: CRM_CHOICES.tier[p.tier].value,
    qnbn_accountmanager: own ? null : `${mgr.name}, ${mgr.title}`.slice(0, 120),
    qnbn_clientsinceyear: own || !c.since ? null : String(c.since),
    qnbn_foundedyear: p.founded ? String(p.founded) : null,
    qnbn_ownership: clip(p.ownershipText, 150),
    qnbn_group: clip(p.group, 200),
    qnbn_groupheadquarters: clip(p.groupHeadquarters, 150),
    qnbn_revenueyear: clip(p.revenueYear, 100),
    qnbn_licence: clip(p.licence, 300),
    qnbn_languages: p.languages,
    ...(own
      ? {}
      : {
          ...reachColumns({ emailaddress2: CLIENT_REACH.email, telephone2: CLIENT_REACH.phone, address1_telephone1: CLIENT_REACH.phone }),
          address2_addresstypecode: 1,
          address2_name: "Accounts payable",
          address2_line1: "Finance department",
          address2_line2: clip([hq.name, street].filter(Boolean).join(", "), 250),
          address2_city: hq.city,
          address2_postofficebox: hq.po,
          address2_country: "Qatar",
          qnbn_billingcycle: p.billing.cycle,
          qnbn_invoicedelivery: p.billing.delivery,
          qnbn_porequired: p.billing.poRequired,
          qnbn_escalationmatrix: escalationMatrix(c, people),
        }),
    ...(p.parent ? { "parentaccountid@odata.bind": accountRef(p.parent) } : {}),
    ...(priceList && !own ? { "defaultpricelevelid@odata.bind": `/pricelevels(${priceList})` } : {}),
    ...(f && !own ? { ...accountKpiBody(f, now), qnbn_sites: clip(f.sites, 2000) || null } : {}),
    ...currency,
  };
}

/** A client's representative with their role, department, escalation level and how to reach them. */
export function contact360Body(p, { withAccount = true } = {}) {
  const base = contactBody(p);
  const person = personOf(p);
  const role = person?.role ?? p.role ?? "";
  const cp = contactProfile({ role, primary: Boolean(p.primary), client: p.client });
  const prof = profileOf(p.client, CLIENT[p.client]);
  const hq = prof?.headOffice;
  const body = {
    ...base,
    department: cp.department,
    ...reachColumns({ emailaddress1: CLIENT_REACH.email, telephone1: CLIENT_REACH.phone, mobilephone: CLIENT_REACH.phone }),
    preferredcontactmethodcode: cp.preferred === "Phone" ? 3 : 2,
    accountrolecode: cp.decisionMaker ? 1 : 2,
    qnbn_contactrole: CRM_CHOICES.contactRole[cp.role].value,
    qnbn_escalationlevel: CRM_CHOICES.escalation[ESCALATION_LEVELS[cp.level - 1]].value,
    qnbn_portaluser: cp.portalUser,
    qnbn_authorisedsignatory: cp.signatory,
    qnbn_language: cp.language,
    ...(p.fromPack ? {} : { description: clip(`${role} at ${CLIENT[p.client]?.name ?? p.client} (${cp.department}). ${ESCALATION_LEVELS[cp.level - 1]} in QNBN's escalation matrix${cp.signatory ? "; authorised to sign orders and agreements" : ""}${cp.portalUser ? "; raises and follows tickets on the TT Web portal" : ""}. Prefers ${cp.preferred === "Phone" ? "a phone call" : "email"}, in ${cp.language}.`, 2000) }),
    ...(hq ? { address1_name: clip(hq.name, 200), address1_line1: hq.line1 && hq.line1 !== hq.city ? clip(hq.line1, 250) : null, address1_line2: hq.line2 && hq.line2 !== hq.city && hq.line2 !== hq.line1 ? hq.line2 : null, address1_city: hq.city, address1_postofficebox: hq.po, address1_country: "Qatar" } : {}),
  };
  if (!withAccount) delete body["parentcustomerid_account@odata.bind"];
  return body;
}

// ---------- the support entitlement: the agreement's support terms for its current term ----------
// Created as a draft, then activated and made the client's default entitlement (only an active one can be the default).
export const entitlementName = (msfaId) => `${msfaId} · Support entitlement`;
export function entitlementBody(c, f) {
  const sla = SLA_PROFILES[c.sla];
  return {
    name: clip(entitlementName(f.msfa.id), 100),
    "customerid_account@odata.bind": accountRef(c.id),
    startdate: day(f.msfa.termStartAt),
    enddate: day(f.msfa.termEndAt - DAY),
    allocationtypecode: 0,
    decreaseremainingon: 1,
    totalterms: 5000,
    restrictcasecreation: false,
    description: clip(`Support under ${f.msfa.id} for the current five-year term. SLA: ${sla?.label ?? c.sla}, fault repair within ${sla?.frtHours ?? "-"} hours${sla?.working ? " (working hours)" : ", around the clock"}. Trouble tickets through the 24×7 NOC, the TT Web portal, email, phone, WhatsApp and the AI service desk; planned works notified 10 working days ahead; monthly or quarterly service reviews.`, 2000),
  };
}

// ---------- the product catalogue (QNBN's published tariffs and its reference offer) ----------
export const CATALOGUE = {
  unitGroup: "QNBN service units",
  baseUnit: "Service",
  priceList: "QNBN Reference Offer 2026",
  priceListDescription: "QNBN's published wholesale tariffs (R-02 to R-06) and its reference-offer prices, in Qatari riyals: monthly recurring charges, with the set-up charge on each product",
  begins: "2026-01-01",
  ends: "2026-12-31",
};
const listPrice = (p) => p.flat ?? p.perHome ?? p.mrc?.first?.[0] ?? 0;
/** QNBN's products as Dynamics 365 products: number, name, family, list price (monthly) and what the tariff says. */
export function catalogueProducts() {
  return Object.entries(PRODUCTS).map(([code, p]) => {
    const dist = (km) => (p.unit === "m" ? `${Math.round(km * 1000).toLocaleString("en-US")} m` : `${km} km`);
    const bands = p.bands ? p.bands.map((b, i) => `${i === 0 ? "under" : `${dist(p.bands[i - 1])} to`} ${dist(b)}: ${qar(p.mrc.first[i])}`).join("; ") : null;
    const price = listPrice(p);
    return {
      code,
      productnumber: `QNBN-${code}`,
      name: p.name,
      family: p.family,
      price,
      description: clip([`${p.family} · tariff ${p.tariff}.`, bands ? `First connection on a route, by radial distance: ${bands}.` : `Monthly charge ${qar(price)}${p.perHome ? " per home connected" : ""}.`, `Set-up charge ${qar(p.nrc)}.`, p.minLinks ? `Minimum order ${p.minLinks} links.` : null, p.termMonths ? `Minimum term ${p.termMonths} months.` : null, p.maxKm ? `Offered up to ${p.unit === "m" ? `${p.maxKm * 1000} m` : `${p.maxKm} km`}.` : null, p.demo ? "Reference-offer price (illustrative)." : null].filter(Boolean).join(" "), 2000),
    };
  });
}

// ---------- the account's timeline: reviews, calls, tasks and notes (each with a stable key for re-runs) ----------
/**
 * The activities a client's account shows: past service reviews (completed) and the next one, the account manager's
 * monthly call, P1 update calls, renewal, collection and order follow-up tasks, and the account plan and relationship
 * notes. `f` is accountFigures; `people` the client's representatives; `opportunities` its pipeline.
 */
export function activityPlan(c, f, { people = [], opportunities = [], now = Date.now() } = {}) {
  const mgr = accountManagerOf(c);
  const named = people.filter((p) => p.client === c.id).map((p) => ({ ...p, ...personOf(p) }));
  const primary = named.find((p) => p.primary) ?? named[0] ?? null;
  const ops = named.find((p) => /noc|duty|operations|network/i.test(p.role ?? "")) ?? primary;
  const key = (k) => `qnbn:${c.id}:${k}`;
  const out = [];
  for (const r of f.reviews) {
    out.push({
      type: "appointment",
      key: key(`review:${r.id}`),
      subject: `${r.cadence} service review · ${c.short} · ${r.period}`,
      start: r.heldAt,
      end: r.heldAt + 90 * 60_000,
      location: r.cadence === "Quarterly" ? "QNBN head office, Al Bidda Tower, West Bay" : "Microsoft Teams",
      description: [`Agenda: service levels (R5 supply, R6 repair), availability, tickets and outages, complaints, invoices and the forecast.`, r.forecast ? `Forecast: ${r.forecast}.` : null, r.held && r.actions?.length ? `Actions agreed:\n${r.actions.map((a) => `- ${a}`).join("\n")}` : null, r.held && r.csat ? `CSAT ${r.csat} / 5.` : null].filter(Boolean).join("\n\n"),
      attendee: primary?.id ?? null,
      done: r.held,
    });
  }
  const callAt = now - (6 + (c.id.length % 9)) * DAY;
  out.push({
    type: "phonecall",
    key: key(`checkin:${dohaDay(callAt).slice(0, 7)}`),
    subject: `Monthly account call with ${primary?.name ?? c.short}`,
    start: callAt,
    to: primary?.id ?? null,
    description: [`${mgr.name} (${mgr.title}) called ${primary ? `${primary.name}, ${primary.role}` : c.name}.`, `Reviewed ${f.services} active services (${qar(f.mrcQar)} a month), ${f.openOrders} open orders${f.lastOrder ? ` (latest ${f.lastOrder.id})` : ""} and ${f.openTickets} open trouble tickets.`, f.msfa ? `Framework agreement ${f.msfa.id}: current term ends ${dateText(f.msfa.termEndAt)}, renewal notice by ${dateText(f.msfa.noticeByAt)}.` : null, f.overdueQar > 0 ? `Raised the overdue balance of ${qar(f.overdueQar)}.` : "No overdue balance."].filter(Boolean).join(" "),
    done: true,
  });
  for (const t of f.p1Recent) {
    out.push({
      type: "phonecall",
      key: key(`p1:${t.id}`),
      subject: `P1 update call · ${t.id}`,
      start: t.openedAt + 25 * 60_000,
      to: ops?.id ?? primary?.id ?? null,
      description: `The QNBN NOC duty manager called ${ops ? `${ops.name}, ${ops.role}` : c.short} about ${t.id}: ${t.title}. ${t.restoredAt ? `Restored ${dateText(t.restoredAt)}; the reason for outage followed in writing.` : "Crew on site; updates every 30 minutes until restored."}`,
      done: true,
    });
  }
  if (f.msfa?.noticeByAt && f.msfa.noticeByAt - now < 400 * DAY) {
    const due = Math.max(now + 3 * DAY, f.msfa.noticeByAt - 60 * DAY);
    out.push({ type: "task", key: key(`renewal:${f.msfa.id}:${dohaDay(f.msfa.noticeByAt)}`), subject: `Renewal proposal for ${f.msfa.id} (notice by ${dateText(f.msfa.noticeByAt)})`, due, description: `Prepare the renewal pack for ${c.name}: ${f.services} services at ${qar(f.mrcQar)} a month, usage and growth, SLA performance and the next five-year term from ${dateText(f.msfa.termEndAt)}. Owner: ${mgr.name}.`, priority: f.msfa.noticeByAt - now < 120 * DAY ? 2 : 1, done: false });
  }
  if (f.overdueQar > 0) out.push({ type: "task", key: key(`collect:${dohaDay(now).slice(0, 7)}`), subject: `Collect the overdue balance of ${qar(f.overdueQar)}`, due: now + 4 * DAY, description: `Invoices past due: ${f.overdueInvoices.join(", ") || "see the invoices tab"}. Remind accounts payable and agree a payment date; late-payment charges apply under the framework agreement.`, priority: f.overdueQar > 100_000 ? 2 : 1, done: false });
  for (const o of f.openOrderList.filter((x) => x.atRisk).slice(0, 2)) out.push({ type: "task", key: key(`order:${o.id}`), subject: `Unblock order ${o.id} (${o.stage})`, due: Math.max(now + DAY, (o.committedAt ?? now) - 2 * DAY), description: `${o.title}. The order is at risk of missing its committed date (${dateText(o.committedAt)}): confirm permits, site access and building readiness with ${primary?.name ?? "the client"}.`, priority: 2, done: false });
  const pipeline = opportunities.filter((o) => o.client === c.id);
  out.push({
    type: "note",
    key: key("plan"),
    subject: `Account plan ${dohaDay(now).slice(0, 4)} · ${c.short}`,
    text: [
      `Relationship: ${c.type}, ${c.sector}; ${SLA_PROFILES[c.sla]?.label ?? c.sla} SLA; account manager ${mgr.name}.`,
      `Today: ${f.services} active services (${f.products || "none"}), ${qar(f.mrcQar)} a month, ${qar(f.annualQar)} a year.`,
      f.msfa ? `Agreement: ${f.msfa.id}, commenced ${dateText(f.msfa.commencedAt)}; current term ${dateText(f.msfa.termStartAt)} to ${dateText(f.msfa.termEndAt)}; notice of non-renewal by ${dateText(f.msfa.noticeByAt)}.` : null,
      pipeline.length ? `Growth: ${pipeline.map((o) => `${o.title} (${qar(o.value)}, ${o.stage})`).join("; ")}.` : "Growth: no open opportunity; propose a diverse route review at the next service review.",
      `Risks: ${[f.openComplaints ? `${f.openComplaints} open complaints` : null, f.overdueQar > 0 ? `${qar(f.overdueQar)} overdue` : null, f.msfa?.status && f.msfa.status !== "Active" ? `agreement ${f.msfa.status.toLowerCase()}` : null].filter(Boolean).join(", ") || "none flagged"}.`,
    ].filter(Boolean).join("\n"),
  });
  out.push({ type: "note", key: key("escalation"), subject: `Escalation matrix · ${c.short}`, text: escalationMatrix(c, people) });
  return out;
}

export const contactRef = (key) => `/contacts(qnbn_contactkey=${odataString(key)})`;
export { day as crmDay, iso as crmIso };
