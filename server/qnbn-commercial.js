// QNBN's client-service and commercial records for the Telecommunications edition, built on the network records of
// server/qnbn-data.js and modelled on QNBN's published Master Services Framework Agreement (MSFA). QNBN's customers are
// organisations, never individuals: each client has a framework agreement (five years, renewing for five unless notice is
// served a year before expiry) with a sub-framework agreement per product family and a named representative on each side
// who meet every month; monthly invoices (cut-off on the 27th, due 30 days after issue, late-payment charges from the 15th
// day after the due date) and the payments against them; billing disputes (notified within 30 days of the invoice, 30 days
// to settle, then senior management, the CEOs and the CRA); complaints from the client's representatives (the website's
// "Complaints and Suggestions" form, email, the technical support line, the account manager, the monthly review or the
// regulator); scheduled maintenance notified to the clients affected; central office access requests; and claims against
// the contractors who cut QNBN's cables. Deterministic for the anchor day, like the rest, so the app, Dynamics 365 and
// Microsoft Fabric hold the same IDs. Invoices, disputes and agreements keep their real calendar dates (billing runs on
// the 27th); the service records move with the network's history so it always ends yesterday.
import { TELECOM } from "./industry-telecom.js";
import { addWorkingDays, addWorkingHours, buildQnbn, CLIENTS, DAY, dohaDay, dohaMidnight, H, hash, isWorkingDay, regionOf, round, SLA_PROFILES, workingDaysBetween } from "./qnbn-data.js";

// ---------- the rules (QNBN's MSFA, and what this model assumes where the MSFA refers to other documents) ----------
export const BILLING = {
  cutoffDay: 27,
  issueDays: 3,
  dueDays: 30,
  lateFromDays: 15,
  // Late payment: 2% over the Central Bank of Qatar base rate (taken here as 4.85%).
  lateRate: 0.0685,
  disputeDays: 30,
  negotiationDays: 30,
  demandDays: 30,
  source: "QNBN Master Services Framework Agreement, clauses 6 (invoices and payments) and 7 (billing disputes)",
};
export const COMPLAINT_RULES = {
  ackWorkingHours: 24,
  resolveWorkingDays: 10,
  escalateWorkingDays: 10,
  source: "QNBN complaint handling as modelled here: acknowledged within 1 working day and resolved within 10; unresolved complaints escalate like the MSFA's disputes (clause 14.3): senior management, the CEOs within 10 working days, then the CRA",
};
export const AGREEMENT_RULES = {
  termYears: 5,
  renewalYears: 5,
  noticeMonths: 12,
  withdrawalNoticeMonths: 12,
  orderTerminationNoticeMonths: 3,
  representativeDays: 14,
  source: "MSFA clauses 2.1 (five-year term, renewed for five unless notice is served a year before expiry), 3.3 (12 months' notice to withdraw a product), 8.10.3 (an ordered product ends on three months' notice with break fees) and 12.1 (representatives named within 14 days, monthly reviews)",
};
export const MAINTENANCE_RULES = { noticeWorkingDays: 10, emergencyHours: 24, source: "MSFA clause 8.3: scheduled maintenance is notified as the sub-framework's Operations Manual sets out (10 working days modelled here) and its interruptions are excused outages" };
export const ACCESS_RULES = { leadWorkingDays: 2, source: "MSFA clause 8.7: clients reach their equipment in QNBN's central offices under the sub-framework's access, safety and security procedures (requests 2 working days ahead, emergencies through the duty NOC manager)" };

export const COMPLAINT_CATEGORIES = {
  repair: { label: "Fault repair took too long", owner: "operations" },
  repeat: { label: "Repeated faults on the same service", owner: "operations" },
  delivery: { label: "Order delivered late (Ready for Use date missed)", owner: "frontoffice" },
  works: { label: "Planned works: short notice or overran", owner: "operations" },
  credit: { label: "Service credit missing or disputed", owner: "finance" },
  billing: { label: "Invoicing and statements", owner: "finance" },
  access: { label: "Central office access delayed or refused", owner: "operations" },
  comms: { label: "Not kept informed during an outage", owner: "x_rania" },
  account: { label: "Account management and responsiveness", owner: "concierge" },
  conduct: { label: "Field crew conduct or damage at our premises", owner: "transport" },
};
export const COMPLAINT_CHANNELS = ["Website form · Complaints and Suggestions", "Email to the Service Desk", "Technical Support line", "Account manager", "Monthly service review", "Referred by the CRA"];
export const SEVERITIES = ["Low", "Medium", "High", "Critical"];
export const COMPLAINT_STATUSES = ["New", "Acknowledged", "Investigating", "Awaiting client", "Resolved", "Closed"];
export const ESCALATION = ["None", "Senior management", "Chief executives", "Referred to the CRA"];
export const DISPUTE_REASONS = {
  ceased: "Ceased service still billed",
  rate: "Charge differs from the tariff or our records",
  discount: "Multi-connection or education discount not applied",
  acceptance: "Charged before acceptance (Ready for Use)",
  duplicate: "Duplicate set-up or patching charge",
  prorata: "First or last month not pro-rated",
  breakfee: "Break fee contested",
};
export const DISPUTE_STATUSES = ["Notified", "Under investigation", "Joint investigation", "Escalated to senior management", "Referred to the CRA", "Resolved"];
export const FAMILY = { "P2P-2": "P2P", "P2P-1F": "P2P", "CO-CO": "COCO", MBH: "MBH", "C2C-2": "MASS", C2NSE: "MASS", GPON: "GPON", COLO: "COLO", XC: "COLO" };
export const FAMILIES = {
  P2P: { label: "Point to Point (tariffs R-02, R-03)", minTermMonths: 3 },
  COCO: { label: "Central office links (CO-CO)", minTermMonths: 12 },
  MBH: { label: "Mobile backhaul", minTermMonths: 12 },
  MASS: { label: "Mass network (tariffs R-05 C2C, R-06 C2NSE)", minTermMonths: 12 },
  GPON: { label: "GPON wholesale access", minTermMonths: 12 },
  COLO: { label: "Colocation and cross-connects", minTermMonths: 12 },
};
// QNBN's own people on the accounts (the MSFA's "QNBN Representative"), by the sectors they look after.
export const ACCOUNT_MANAGERS = [
  { id: "AM-1", name: "Noor Al-Jaber", title: "Key Account Manager, Government & Public Sector", sectors: ["Government & security", "Transport & customs", "Utilities"] },
  { id: "AM-2", name: "Faisal Al-Nuaimi", title: "Key Account Manager, Operators & Wholesale", sectors: ["Telecom operators", "Cloud & data centres"] },
  { id: "AM-3", name: "Lamia Haddad", title: "Key Account Manager, Energy & Finance", sectors: ["Energy", "Finance"] },
  { id: "AM-4", name: "Tariq Al-Obaidli", title: "Key Account Manager, Health, Education & Media", sectors: ["Health", "Education", "Media & broadcast", "Real estate & hospitality", "Events & venues"] },
];
export const accountManagerOf = (client) => ACCOUNT_MANAGERS.find((m) => m.sectors.includes(client?.sector)) ?? ACCOUNT_MANAGERS[0];
export const WORK_TYPES = [
  ["Splice closure re-entry", 0.24],
  ["Closure replacement", 0.14],
  ["Cable diversion for road works", 0.18],
  ["ODF re-termination", 0.12],
  ["Central office power maintenance", 0.1],
  ["Duct repair", 0.12],
  ["Fibre re-route for a utility diversion", 0.1],
];
export const ACCESS_PURPOSES = ["Install new equipment in our rack", "Replace a failed line card", "Cross-connect patching inspection", "Annual audit of our colocation space", "Power feed upgrade survey", "Emergency: equipment down in our rack"];
// Fictional contractors held liable for third-party damage (claims are against the works' contractor, not the authority).
export const CONTRACTORS = ["Doha Roadworks Co.", "Lusail Infra Contractors", "Peninsula Utilities Works", "Gulf Pipeline Services", "Al Sadd Civil Engineering", "Mesaieed Earthmoving"];

// ---------- small helpers ----------
/** A seeded random sequence for `text` (mulberry32: nearby seeds give unrelated sequences, unlike an LCG). */
export function rng(text) {
  let a = (hash(text) ^ 0x9e3779b9) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (rand, list) => list[Math.floor(rand() * list.length) % list.length];
const weighted = (rand, pairs) => {
  const total = pairs.reduce((s, [, w]) => s + w, 0);
  let r = rand() * total;
  for (const [value, w] of pairs) if ((r -= w) <= 0) return value;
  return pairs.at(-1)[0];
};
const between = (rand, lo, hi) => lo + (hi - lo) * rand();
const CLIENT = Object.fromEntries(CLIENTS.map((c) => [c.id, c]));
const PACK = Object.fromEntries(TELECOM.contacts.map((c) => [c.key, c]));
const SPECIALIST = Object.fromEntries(TELECOM.specialists.map((s) => [`x_${s.ref}`, s.name]));
export const codeOf = (clientId) => String(clientId).replace(/^ACC-/, "");
/** That Doha day at `hour` (decimal hours), as epoch milliseconds. */
const dayAt = (ms, hour) => dohaMidnight(dohaDay(ms)) + Math.round(hour * H);
/** The first working day at or after `ms`, at `hour`. */
function workingDayAt(ms, hour) {
  let t = dayAt(ms, hour);
  for (let guard = 0; !isWorkingDay(t) && guard < 7; guard++) t += DAY;
  return t;
}
/** Years added to a Doha date (calendar arithmetic). */
export function addYears(ms, years) {
  const d = new Date(ms + 3 * H);
  d.setUTCFullYear(d.getUTCFullYear() + years);
  return d.getTime() - 3 * H;
}
/** A client's people as the records name them (the pack's contacts by key, the generated ones by name). */
export function personOf(p) {
  if (!p) return null;
  const pack = p.fromPack ? PACK[p.id] : null;
  return { key: p.id, name: pack?.name ?? p.name ?? p.id, role: pack?.role ?? p.role ?? null };
}
/** An agent's name for the records (the edition's specialists keep theirs when the app is not running). */
export const agentLabel = (key, agents = null) => agents?.[key]?.name ?? TELECOM.agents?.[key]?.name ?? SPECIALIST[key] ?? key;

// ---------- statuses: what each record is at a moment (the records carry their planned times) ----------
export function complaintStatus(c, now = Date.now()) {
  if (c.closedAt && c.closedAt <= now) return "Closed";
  if (c.resolvedAt && c.resolvedAt <= now) return "Resolved";
  if (!c.acknowledgedAt || c.acknowledgedAt > now) return "New";
  if (c.awaitingClientAt && c.awaitingClientAt <= now) return "Awaiting client";
  return c.investigatingAt && c.investigatingAt <= now ? "Investigating" : "Acknowledged";
}
/** The escalation level a complaint has reached by `now` (0 none, 1 senior management, 2 the CEOs, 3 the CRA). */
export const escalationOf = (c, now = Date.now()) => (c.escalations ?? []).filter((e) => e.at <= now).reduce((level, e) => Math.max(level, e.level), 0);
export const complaintOpen = (c, now = Date.now()) => !["Resolved", "Closed"].includes(complaintStatus(c, now));

export function disputeStatus(d, now = Date.now()) {
  if (d.resolvedAt && d.resolvedAt <= now) return d.outcome === "Referred to the CRA" ? "Referred to the CRA" : "Resolved";
  if (d.craAt && d.craAt <= now) return "Referred to the CRA";
  if (d.escalatedAt && d.escalatedAt <= now) return "Escalated to senior management";
  if (d.jointAt && d.jointAt <= now) return "Joint investigation";
  if (d.investigatingAt && d.investigatingAt <= now) return "Under investigation";
  return "Notified";
}
export const disputeOpen = (d, now = Date.now()) => d.noticeAt <= now && !(d.resolvedAt && d.resolvedAt <= now);

/** An invoice at a moment: paid so far, credited, the balance and its status. */
export function invoiceState(inv, now = Date.now()) {
  if (inv.issuedAt > now) return { status: "Draft", paid: 0, credited: 0, balance: inv.total, daysOverdue: 0, lastPaymentAt: null, disputed: 0 };
  const payments = (inv.payments ?? []).filter((p) => p.at <= now);
  const paid = round(payments.reduce((s, p) => s + p.amount, 0), 2);
  const credited = inv.creditedAt && inv.creditedAt <= now ? (inv.credited ?? 0) : 0;
  const balance = Math.max(0, round(inv.total - paid - credited, 2));
  const disputed = inv.dispute && inv.disputeNoticeAt <= now && !(inv.disputeResolvedAt && inv.disputeResolvedAt <= now) ? (inv.disputeAmount ?? 0) : 0;
  const lastPaymentAt = payments.length ? Math.max(...payments.map((p) => p.at)) : null;
  const overdue = balance > 0.5 && now > inv.dueAt;
  const status = balance <= 0.5 ? (lastPaymentAt && lastPaymentAt > inv.dueAt + DAY ? "Paid late" : "Paid") : disputed && balance <= disputed + 0.5 ? "Disputed" : overdue ? (paid > 0 ? "Part paid, overdue" : "Overdue") : paid > 0 ? "Part paid" : "Open";
  return { status, paid, credited, balance, daysOverdue: overdue ? Math.floor((now - inv.dueAt) / DAY) : 0, lastPaymentAt, disputed };
}

export function workStatus(w, now = Date.now()) {
  if (w.outcome === "Cancelled") return w.cancelledAt && w.cancelledAt <= now ? "Cancelled" : now < w.notifiedAt ? "Planned" : "Notified";
  if (now < w.windowStartAt) return w.notifiedAt <= now ? "Notified" : "Planned";
  if (now < w.windowEndAt + (w.overranMin ?? 0) * 60_000) return "In progress";
  return w.outcome ?? "Completed";
}

export function accessStatus(a, now = Date.now()) {
  if (!a.decidedAt || a.decidedAt > now) return "Requested";
  if (a.decision === "Rejected") return "Rejected";
  if (a.cancelledAt && a.cancelledAt <= now) return "Cancelled";
  if (now < a.slotStartAt) return "Approved";
  if (now < a.slotEndAt) return a.outcome === "No-show" ? "Approved" : "On site";
  return a.outcome ?? "Completed";
}

export function claimStatus(c, now = Date.now()) {
  if (c.closedAt && c.closedAt <= now) return c.outcome;
  if (c.negotiatingAt && c.negotiatingAt <= now) return "Under negotiation";
  if (c.acknowledgedAt && c.acknowledgedAt <= now) return "Acknowledged by the contractor";
  return "Raised";
}

/** The framework agreement's current five-year term at a moment, and the last day to serve notice of non-renewal. */
export function agreementTerm(a, now = Date.now()) {
  let start = a.commencedAt;
  let renewals = 0;
  for (let guard = 0; addYears(start, AGREEMENT_RULES.termYears) <= now && guard < 20; guard++) {
    start = addYears(start, AGREEMENT_RULES.termYears);
    renewals++;
  }
  const end = addYears(start, AGREEMENT_RULES.termYears);
  return { termStartAt: start, termEndAt: end, noticeByAt: addYears(end, -1), renewals };
}
export function agreementStatus(a, now = Date.now()) {
  if (a.negotiation) return "In negotiation";
  if (a.endsAt && a.endsAt <= now) return "Expired";
  if (a.type !== "msfa") return "Active";
  const { noticeByAt } = agreementTerm(a, now);
  if (now >= noticeByAt) return "Renewing (notice date passed)";
  return noticeByAt - now <= 180 * DAY ? "Renewal decision due" : "Active";
}

export const reviewStatus = (r, now = Date.now()) => (r.heldAt > now ? "Scheduled" : "Held");

// Event names for status changes, the same in the runtime's live events, Dynamics 365's sync and Fabric's history rows.
export const DISPUTE_EVENT = { Notified: "notified", "Under investigation": "investigating", "Joint investigation": "joint-investigation", "Escalated to senior management": "escalated", "Referred to the CRA": "referred-to-cra", Resolved: "resolved" };
export const CLAIM_EVENT = { Raised: "raised", "Acknowledged by the contractor": "acknowledged", "Under negotiation": "negotiating" };
/** A claim's event: raised, acknowledged, negotiating, or closed (whatever the outcome). */
export const claimEvent = (status) => CLAIM_EVENT[status] ?? "closed";

// ---------- the clients' people (each client is an organisation; these are the people who speak for it) ----------
function peopleIndex(contacts) {
  const by = new Map();
  for (const p of contacts) {
    if (!by.has(p.client)) by.set(p.client, []);
    by.get(p.client).push(p);
  }
  const of = (id) => by.get(id) ?? [];
  const primary = (id) => of(id).find((p) => p.primary) ?? of(id)[0];
  return {
    representative: (id) => personOf(primary(id)),
    commercial: (id) => personOf(of(id).find((p) => p.kind === "commercial") ?? primary(id)),
    technical: (id, rand) => {
      const tech = of(id).filter((p) => p.fromPack || p.kind === "technical");
      return personOf(tech.length ? pick(rand, tech) : primary(id));
    },
  };
}

// ---------- agreements: one framework agreement per client, a sub-framework agreement per product family ----------
function buildAgreements({ end, services, opportunities, people }) {
  const out = [];
  const byClient = new Map();
  for (const s of services) {
    if (!byClient.has(s.client)) byClient.set(s.client, []);
    byClient.get(s.client).push(s);
  }
  for (const c of CLIENTS) {
    const rand = rng(`msfa:${c.id}`);
    const commencedAt = dohaMidnight(`${c.since}-${String(1 + Math.floor(rand() * 12)).padStart(2, "0")}-${String(1 + Math.floor(rand() * 27)).padStart(2, "0")}`) + 10 * H;
    const mine = (byClient.get(c.id) ?? []).filter((s) => s.status !== "ceased");
    const live = mine.filter((s) => s.status === "active");
    const mgr = accountManagerOf(c);
    const rep = people.representative(c.id);
    const families = [...new Set(mine.map((s) => FAMILY[s.product]))];
    const msfa = {
      id: `MSFA-${codeOf(c.id)}`,
      type: "msfa",
      client: c.id,
      title: `Master Services Framework Agreement · ${c.short}`,
      commencedAt,
      signedAt: commencedAt - (8 + Math.floor(rand() * 25)) * DAY,
      edition: c.since >= 2024 ? "MSFA 2024" : "Original agreement, aligned to the 2024 MSFA",
      qnbnRepresentative: mgr.name,
      qnbnRepresentativeTitle: mgr.title,
      clientRepresentative: rep?.name ?? null,
      clientRepresentativeKey: rep?.key ?? null,
      slaProfile: c.sla,
      services: live.length,
      monthlyValue: round(live.reduce((s, x) => s + (x.mrc ?? 0), 0)),
      families,
    };
    out.push(msfa);
    for (const fam of families) {
      const list = mine.filter((s) => FAMILY[s.product] === fam);
      const running = list.filter((s) => s.status === "active");
      const first = Math.min(...list.map((s) => s.activatedOn ?? end));
      const sla = fam === "MBH" || fam === "GPON" ? "Enhanced" : fam === "COLO" ? "Standard" : c.sla;
      out.push({
        id: `SFA-${codeOf(c.id)}-${fam}`,
        type: "sfa",
        parent: msfa.id,
        client: c.id,
        family: fam,
        title: `${FAMILIES[fam].label} · ${c.short}`,
        commencedAt: dayAt(Math.max(commencedAt, Math.min(first, end) - 21 * DAY), 10),
        slaProfile: sla,
        frtHours: SLA_PROFILES[sla].frtHours,
        minTermMonths: FAMILIES[fam].minTermMonths,
        acceptanceWorkingDays: 5,
        maintenanceNoticeWorkingDays: MAINTENANCE_RULES.noticeWorkingDays,
        operationsManual: "QNBN Operations Manual v4.1",
        services: running.length,
        pending: list.filter((s) => s.status === "pending").length,
        monthlyValue: round(running.reduce((s, x) => s + (x.mrc ?? 0), 0)),
        products: [...new Set(list.map((s) => s.product))],
        qnbnRepresentative: mgr.name,
        clientRepresentative: rep?.name ?? null,
      });
    }
  }
  // Sub-framework agreements under negotiation: a client's late-stage opportunity for a product family it does not buy yet.
  for (const o of opportunities.filter((x) => ["Negotiate", "Propose"].includes(x.stage))) {
    const fam = FAMILY[o.product];
    const id = `SFA-${codeOf(o.client)}-${fam}`;
    if (!fam || out.some((a) => a.id === id)) continue;
    const c = CLIENT[o.client];
    out.push({ id, type: "sfa", parent: `MSFA-${codeOf(o.client)}`, client: o.client, family: fam, title: `${FAMILIES[fam].label} · ${c.short}`, commencedAt: null, negotiation: true, opportunity: o.id, expectedAt: o.closeAt, slaProfile: c.sla, frtHours: SLA_PROFILES[c.sla].frtHours, minTermMonths: FAMILIES[fam].minTermMonths, services: 0, pending: 0, monthlyValue: round(o.mrc), products: [o.product], qnbnRepresentative: accountManagerOf(c).name, clientRepresentative: people.representative(o.client)?.name ?? null });
  }
  return out;
}

// ---------- invoices, payments and billing disputes ----------
const CHRONIC_LATE = new Set(["ACC-MME", "ACC-MOEHE", "ACC-QM", "ACC-JAIDAH"]);
/** How a client pays: days from issue (low, high), the chance of paying in two parts and of paying well past the due date. */
export function paymentProfile(c) {
  if (CHRONIC_LATE.has(c.id)) return { lo: 45, hi: 95, partial: 0.3, late: 0.45 };
  if (c.type === "Licensed operator (wholesale)") return { lo: 18, hi: 29, partial: 0.03, late: 0.04 };
  if (["Hyperscaler", "International carrier"].includes(c.type)) return { lo: 12, hi: 26, partial: 0.01, late: 0.02 };
  if (["Government", "Regulator"].includes(c.type)) return { lo: 24, hi: 55, partial: 0.12, late: 0.18 };
  return { lo: 15, hi: 34, partial: 0.05, late: 0.08 };
}
/** When and how much a client will pay against an invoice (the amount withheld in a dispute is left out). */
export function plannedPayments(inv, client, rand, withheld = 0) {
  const p = paymentProfile(client);
  let days = p.lo + (p.hi - p.lo) * rand() ** 1.3;
  if (rand() < p.late) days += 15 + rand() * 30;
  const first = workingDayAt(inv.issuedAt + days * DAY, 10 + rand() * 5);
  const due = round(inv.total - withheld, 2);
  if (due <= 0) return [];
  if (rand() < p.partial) {
    const part = round(due * between(rand, 0.6, 0.9), 2);
    return [
      { at: first, amount: part, remittance: rand() > 0.07 },
      { at: workingDayAt(first + between(rand, 15, 40) * DAY, 11), amount: round(due - part, 2), remittance: rand() > 0.07 },
    ];
  }
  return [{ at: first, amount: due, remittance: rand() > 0.07 }];
}
/** Late-payment charges for an invoice paid after the 15th day past its due date (MSFA 6.3.3). */
export function latePaymentCharge(inv) {
  const graceEnd = inv.dueAt + BILLING.lateFromDays * DAY;
  let charge = 0;
  let paid = 0;
  for (const p of [...(inv.payments ?? [])].sort((a, b) => a.at - b.at)) {
    const owed = Math.max(0, inv.total - (inv.disputeAmount ?? 0) - paid);
    if (p.at > graceEnd) charge += Math.min(owed, p.amount) * BILLING.lateRate * ((p.at - graceEnd) / (365 * DAY));
    paid += p.amount;
  }
  return round(charge, 2);
}
/** A billing run's dates: the period to the 27th, the invoice three days later (a working day) and its due date. */
export function billingRun(year, month) {
  const mm = String(month).padStart(2, "0");
  const periodEndAt = dohaMidnight(`${year}-${mm}-${String(BILLING.cutoffDay).padStart(2, "0")}`) + DAY - 1;
  const prev = new Date(Date.UTC(year, month - 2, BILLING.cutoffDay + 1));
  const periodStartAt = dohaMidnight(prev.toISOString().slice(0, 10));
  const issuedAt = workingDayAt(periodEndAt + 1 + (BILLING.issueDays - 1) * DAY, 9);
  return { key: `${year}-${mm}`, code: `${String(year).slice(2)}${mm}`, periodStartAt, periodEndAt, issuedAt, dueAt: issuedAt + BILLING.dueDays * DAY };
}
/**
 * An invoice's fields once its billing dispute is settled at `now` with `credit`: the history's planned settlement (the
 * payment of the withheld amount, a credit note) gives way to the real one, so nothing is paid or credited twice.
 */
export function settledInvoice(inv, dispute, { credit, creditNote, now, payAt }) {
  const owed = round(dispute.amount - credit, 2);
  const payments = (inv.payments ?? []).filter((p) => !(p.dispute === dispute.id && p.at > now));
  const plannedCredit = inv.creditedAt && inv.creditedAt > now;
  return {
    disputeResolvedAt: now,
    payments: owed > 0 ? [...payments, { id: `PAY-${dispute.id}`, at: payAt, amount: owed, remittance: true, dispute: dispute.id }] : payments,
    ...(credit ? { credited: credit, creditedAt: now, creditNote } : plannedCredit ? { credited: 0, creditedAt: null, creditNote: null } : {}),
  };
}
/** An invoice's lines from a month's charges (recurring by product family, set-up, credits, carried late charges). */
export function invoiceLines(rows, carried = []) {
  const lines = [];
  const fam = new Map();
  for (const r of rows) {
    const f = FAMILY[r.product] ?? "P2P";
    const x = fam.get(f) ?? { services: 0, mrc: 0, nrc: 0, credits: 0 };
    x.services += r.services ?? 0;
    x.mrc += r.mrc ?? 0;
    x.nrc += r.nrc ?? 0;
    x.credits += r.credits ?? 0;
    fam.set(f, x);
  }
  for (const [f, x] of fam) if (x.mrc > 0) lines.push({ kind: "recurring", family: f, label: `Recurring charges · ${FAMILIES[f].label}`, services: x.services, amount: round(x.mrc, 2) });
  const nrc = [...fam.values()].reduce((s, x) => s + x.nrc, 0);
  if (nrc > 0) lines.push({ kind: "one-time", label: "Set-up and patching (new connections)", amount: round(nrc, 2) });
  const credits = [...fam.values()].reduce((s, x) => s + x.credits, 0);
  if (credits > 0) lines.push({ kind: "credit", label: "Service credits (Service Levels & Service Credits annex)", amount: -round(credits, 2) });
  for (const c of carried) lines.push(c);
  return lines;
}

function buildBilling({ end, revenue, services, people }) {
  const anchor = new Date(end + 3 * H);
  const runs = [];
  for (let k = 12; k >= 0; k--) {
    const d = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() - k, 1));
    const run = billingRun(d.getUTCFullYear(), d.getUTCMonth() + 1);
    if (run.issuedAt <= end) runs.push(run);
  }
  runs.splice(0, Math.max(0, runs.length - 11));
  const byMonth = new Map();
  for (const r of revenue) {
    const key = `${r.month}|${r.client}`;
    if (!byMonth.has(key)) byMonth.set(key, []);
    byMonth.get(key).push(r);
  }
  const ceasedIn = (clientId, run) => services.filter((s) => s.client === clientId && s.ceasedOn && s.ceasedOn >= run.periodStartAt - 30 * DAY && s.ceasedOn <= run.periodEndAt);
  const newIn = (clientId, run) => services.filter((s) => s.client === clientId && s.activatedOn && s.activatedOn >= run.periodStartAt && s.activatedOn <= run.periodEndAt);
  // Disputes the story needs open now (the latest runs), then the history's ordinary ones.
  const FORCED = new Map([
    [`${runs.at(-1).key}|ACC-MOEHE`, ["discount", 9, false]],
    [`${runs.at(-1).key}|ACC-VODAFONE`, ["duplicate", 16, false]],
    [`${runs.at(-1).key}|ACC-JAIDAH`, ["acceptance", 21, false]],
    [`${runs.at(-2).key}|ACC-MME`, ["rate", 12, true, 40]],
  ]);
  const invoices = [];
  const disputes = [];
  let disputeSeq = 0;
  let creditSeq = 0;
  let paySeq = 0;
  const carried = new Map();
  for (const run of runs) {
    let seq = 0;
    for (const c of CLIENTS) {
      const rows = byMonth.get(`${run.key}|${c.id}`) ?? [];
      if (!rows.some((r) => r.mrc > 0 || r.nrc > 0)) continue;
      const rand = rng(`inv:${run.key}:${c.id}`);
      const lines = invoiceLines(rows, (carried.get(c.id) ?? []).filter((x) => x.at <= run.periodEndAt).map(({ at, ...line }) => line));
      carried.set(c.id, (carried.get(c.id) ?? []).filter((x) => x.at > run.periodEndAt));
      const total = round(lines.reduce((s, l) => s + l.amount, 0), 2);
      if (total <= 0) continue;
      const inv = { id: `INV-${run.code}-${String(++seq).padStart(4, "0")}`, client: c.id, period: run.key, periodStartAt: run.periodStartAt, periodEndAt: run.periodEndAt, issuedAt: run.issuedAt, dueAt: run.dueAt, currency: "QAR", addressedTo: `${c.name} · Accounts payable`, lines, total, payments: [], dispute: null };
      // A billing dispute on this invoice? (notified within 30 days of the invoice; the disputed amount is withheld)
      const forced = FORCED.get(`${run.key}|${c.id}`);
      const ceased = ceasedIn(c.id, run);
      const fresh = newIn(c.id, run);
      let reason = forced?.[0] ?? null;
      if (!reason && rand() < 0.035 + (c.education ? 0.06 : 0) + (ceased.length ? 0.06 : 0) + (fresh.length ? 0.03 : 0) && run !== runs.at(-1)) reason = c.education && rand() < 0.5 ? "discount" : ceased.length && rand() < 0.6 ? "ceased" : fresh.length ? pick(rand, ["acceptance", "duplicate", "prorata"]) : pick(rand, ["rate", "breakfee", "prorata"]);
      let dispute = null;
      if (reason) {
        const recurring = lines.filter((l) => l.kind === "recurring").sort((a, b) => b.amount - a.amount);
        const svc = (ceased[0] ?? fresh[0] ?? services.find((s) => s.client === c.id && s.status === "active"))?.mrc ?? total * 0.05;
        const amount = round(Math.min(total * 0.4, { ceased: svc, rate: (recurring[0]?.amount ?? total) * between(rand, 0.04, 0.09), discount: (recurring.find((l) => l.family === "P2P")?.amount ?? total) * 0.15 * between(rand, 0.04, 0.12), acceptance: fresh.reduce((s, x) => s + x.mrc, 0) * 0.5 || svc * 0.5, duplicate: pick(rand, [2100, 3500, 380, 760]), prorata: svc * between(rand, 0.3, 0.7), breakfee: svc * between(rand, 1, 3) * 0.5 }[reason]), 2);
        const noticeAt = forced ? workingDayAt(run.issuedAt + forced[1] * DAY, 11) : workingDayAt(run.issuedAt + between(rand, 4, 26) * DAY, 9 + rand() * 7);
        const escalate = forced ? forced[2] : rand() < 0.14;
        const cra = !forced && escalate && rand() < 0.3;
        const investigatingAt = noticeAt + between(rand, 2, 20) * H;
        const jointAt = rand() < 0.35 ? noticeAt + between(rand, 6, 14) * DAY : null;
        const escalatedAt = escalate ? noticeAt + (BILLING.negotiationDays + between(rand, 1, 3)) * DAY : null;
        const craAt = cra ? escalatedAt + between(rand, 12, 20) * DAY : null;
        const resolvedAt = cra ? craAt + between(rand, 30, 50) * DAY : forced?.[3] ? escalatedAt + forced[3] * DAY : escalate ? escalatedAt + between(rand, 10, 28) * DAY : noticeAt + between(rand, 7, 29) * DAY;
        const outcome = weighted(rand, [["Credit note issued", 0.55], ["Charges confirmed", 0.3], ["Partly upheld", 0.15]]);
        const creditAmount = outcome === "Credit note issued" ? amount : outcome === "Partly upheld" ? round(amount / 2, 2) : 0;
        const contact = people.commercial(c.id);
        dispute = { id: `BD-${run.code.slice(0, 2)}-${String(++disputeSeq).padStart(3, "0")}`, invoice: inv.id, client: c.id, contact: contact?.name ?? null, contactKey: contact?.key ?? null, reason, reasonLabel: DISPUTE_REASONS[reason], amount, invoiceTotal: total, invoiceIssuedAt: run.issuedAt, noticeAt, negotiationDueAt: noticeAt + BILLING.negotiationDays * DAY, investigatingAt, jointAt, escalatedAt, craAt, resolvedAt, outcome, creditAmount, creditNote: creditAmount ? `CN-${run.code}-${String(++creditSeq).padStart(3, "0")}` : null, owner: "finance", channel: "Billing Dispute Notice by email to the QNBN representative" };
        disputes.push(dispute);
        Object.assign(inv, { dispute: dispute.id, disputeAmount: amount, disputeNoticeAt: noticeAt, disputeResolvedAt: resolvedAt });
        if (creditAmount) Object.assign(inv, { credited: creditAmount, creditedAt: resolvedAt, creditNote: dispute.creditNote });
      }
      inv.payments = plannedPayments(inv, c, rand, dispute?.amount ?? 0);
      if (dispute && dispute.outcome !== "Credit note issued") inv.payments.push({ at: workingDayAt(dispute.resolvedAt + between(rand, 4, 12) * DAY, 12), amount: round(dispute.amount - dispute.creditAmount, 2), remittance: true, dispute: dispute.id });
      for (const p of inv.payments) p.id = `PAY-${run.code}-${String(++paySeq).padStart(5, "0")}`;
      const lpc = latePaymentCharge(inv);
      if (lpc > 0) {
        const last = Math.max(...inv.payments.map((p) => p.at));
        carried.set(c.id, [...(carried.get(c.id) ?? []), { at: last, kind: "late", label: `Late payment charges · ${inv.id}`, amount: lpc }]);
        inv.latePaymentCharge = lpc;
      }
      invoices.push(inv);
    }
  }
  return { invoices, disputes };
}

const activeAt = (s, t) => s.activatedOn && s.activatedOn <= t && (!s.ceasedOn || s.ceasedOn > t);
function subWorkingDays(ms, n) {
  let t = ms;
  for (let k = 0, guard = 0; k < n && guard < 400; guard++) {
    t -= DAY;
    if (isWorkingDay(t)) k++;
  }
  return t;
}
/** The night window of a working day (01:00 to 05:00 Doha) on or after `ms`. */
const nightOf = (ms, startHour = 1, hours = 4) => {
  const s = workingDayAt(ms, startHour);
  return [s, s + hours * H];
};

// ---------- scheduled maintenance (planned works): notified to every client with a service on the cable ----------
function buildWorks({ start, end, net, services, tickets, permits }) {
  const SEG = Object.fromEntries(net.segments.map((s) => [s.id, s]));
  const SITE = Object.fromEntries(net.sites.map((s) => [s.id, s]));
  const riding = new Map();
  for (const s of services) for (const id of s.path ?? []) (riding.get(id) ?? riding.set(id, []).get(id)).push(s);
  const trunk = net.segments.filter((s) => s.tier !== "access" && riding.has(s.id));
  const cos = net.sites.filter((s) => s.id.startsWith("CO-"));
  const works = [];
  const add = (rand, { type, segment = null, site = null, windowStartAt, windowEndAt, notifiedAt, outcome, overranMin = 0, ticket = null, upcoming = false }) => {
    const seg = SEG[segment];
    const on = (seg ? riding.get(seg.id) ?? [] : services.filter((s) => s.aEnd === site || s.bEnd === site)).filter((s) => activeAt(s, windowStartAt) || (upcoming && s.status === "active"));
    const down = on.filter((s) => !(seg && s.protection?.length && !s.protection.includes(seg.id)) && !(site && s.product === "COLO"));
    const noticeDays = workingDaysBetween(dohaMidnight(dohaDay(notifiedAt)), dohaMidnight(dohaDay(windowStartAt)));
    const permit = seg && /road|diversion|duct/i.test(type) ? (permits.find((p) => p.segment === seg.id && p.startsAt <= windowStartAt && p.endsAt >= windowStartAt)?.id ?? null) : null;
    const crew = /power/i.test(type) ? "Gulf MEP Services" : /duct|diversion|road/i.test(type) ? "Al Waab Civil Contracting" : pick(rand, ["Gulf FiberWorks splicing crew A", "Gulf FiberWorks splicing crew B", "QNBN field team 1 (Doha)"]);
    const w = {
      id: null,
      type,
      title: seg ? `${type} on ${seg.id} (${seg.name})` : `${type} at ${SITE[site]?.name ?? site}`,
      segment: seg?.id ?? null,
      site: site ?? seg?.from ?? null,
      region: seg ? regionOf(SITE[seg.from]) : regionOf(SITE[site]),
      notifiedAt,
      windowStartAt,
      windowEndAt,
      noticeWorkingDays: noticeDays,
      shortNotice: noticeDays < MAINTENANCE_RULES.noticeWorkingDays && windowStartAt - notifiedAt >= MAINTENANCE_RULES.emergencyHours * H,
      emergency: windowStartAt - notifiedAt < MAINTENANCE_RULES.emergencyHours * H,
      services: on.map((s) => s.id),
      servicesAffected: on.length,
      servicesDown: down.length,
      clients: [...new Set(on.map((s) => s.client))],
      expectedOutageMin: down.length ? Math.round(((windowEndAt - windowStartAt) / 60_000) * between(rand, 0.25, 0.6)) : 0,
      outcome,
      overranMin,
      cancelledAt: outcome === "Cancelled" ? Math.min(windowStartAt - 3 * H, notifiedAt + between(rand, 1, 6) * DAY) : null,
      ticket,
      permit,
      crew,
      owner: "operations",
      approvedBy: `${PACK.c_noc_manager?.name ?? "Duty NOC Manager"} (Duty NOC Manager)`,
      excused: true,
    };
    works.push(w);
    return w;
  };
  // 1. The planned works behind the "planned maintenance overrun" faults: their window ran over.
  for (const t of tickets.filter((x) => x.cause === "planned" && x.segment && !x.incident)) {
    const rand = rng(`pw:${t.id}`);
    const windowEndAt = t.openedAt - Math.round(between(rand, 0, 20)) * 60_000;
    const windowStartAt = windowEndAt - Math.round(between(rand, 2, 4)) * H;
    add(rand, { type: weighted(rand, WORK_TYPES), segment: t.segment, windowStartAt, windowEndAt, notifiedAt: dayAt(subWorkingDays(windowStartAt, 10 + Math.floor(rand() * 4)), 10 + rand() * 4), outcome: "Overran", overranMin: Math.round(((t.restoredAt ?? t.expectedRestoreAt ?? t.openedAt) - windowEndAt) / 60_000), ticket: t.id });
  }
  // 2. The rest of the calendar: about three a week, mostly at night with ten working days' notice.
  for (let day = 0; day < 90; day++) {
    const rand = rng(`works:${dohaDay(end)}:${day}`);
    const date = start + day * DAY;
    if (!isWorkingDay(date + 12 * H) || rand() > 0.9) continue;
    const type = weighted(rand, WORK_TYPES);
    const power = /power/i.test(type);
    const seg = power ? null : weighted(rand, trunk.map((s) => [s, (riding.get(s.id)?.length ?? 1) ** 0.5 * s.lengthKm ** 0.3]));
    const site = power ? pick(rand, cos).id : null;
    const [windowStartAt, windowEndAt] = nightOf(date, 1, 3 + Math.floor(rand() * 3));
    const r = rand();
    const notifiedAt = r < 0.06 ? windowStartAt - between(rand, 4, 20) * H : r < 0.18 ? dayAt(subWorkingDays(windowStartAt, 3 + Math.floor(rand() * 6)), 10 + rand() * 5) : dayAt(subWorkingDays(windowStartAt, 10 + Math.floor(rand() * 6)), 9 + rand() * 6);
    const outcome = weighted(rand, [["Completed", 0.88], ["Cancelled", 0.07], ["Overran", 0.05]]);
    add(rand, { type: r < 0.06 && !power ? "Emergency closure replacement" : type, segment: seg?.id ?? null, site, windowStartAt, windowEndAt, notifiedAt, outcome, overranMin: outcome === "Overran" ? Math.round(between(rand, 15, 45)) : 0 });
  }
  // 3. What is coming: the next three weeks, most of them already notified.
  for (let k = 0; k < 9; k++) {
    const rand = rng(`works-next:${dohaDay(end)}:${k}`);
    const type = k === 0 ? "Central office power maintenance" : weighted(rand, WORK_TYPES.filter(([t]) => !/power/i.test(t)));
    const power = /power/i.test(type);
    const seg = power ? null : weighted(rand, trunk.map((s) => [s, (riding.get(s.id)?.length ?? 1) ** 0.5]));
    // One of them went out yesterday with four working days' notice (short of the ten the clients expect).
    const shortNotice = k === 2 ? dayAt(subWorkingDays(end, 1), 11) : null;
    const [windowStartAt, windowEndAt] = shortNotice ? nightOf(addWorkingDays(shortNotice, 4), 1, 4) : nightOf(end + (1 + Math.floor((k * 21) / 9) + Math.floor(rand() * 2)) * DAY, 1, 3 + Math.floor(rand() * 2));
    const notifiedAt = shortNotice ?? dayAt(subWorkingDays(windowStartAt, 10 + Math.floor(rand() * 5)), 10 + rand() * 4);
    add(rand, { type, segment: seg?.id ?? null, site: power ? "CO-WB" : null, windowStartAt, windowEndAt, notifiedAt, outcome: k === 6 ? "Cancelled" : "Completed", upcoming: true });
  }
  works.sort((a, b) => a.windowStartAt - b.windowStartAt);
  works.forEach((w, i) => (w.id = `PW-${dohaDay(end).slice(2, 4)}-${String(301 + i).padStart(4, "0")}`));
  return works;
}

// ---------- central office access requests (colocated equipment, cross-connects, CO-CO links) ----------
const REJECT_REASONS = ["Requested less than 2 working days ahead and not an emergency", "Visitor names and civil IDs missing from the request", "Clashes with the central office power maintenance window", "A visitor's QNBN safety induction has expired"];
function buildAccess({ start, end, net, services, people }) {
  const SITE = Object.fromEntries(net.sites.map((s) => [s.id, s]));
  const presence = new Map();
  for (const s of services.filter((x) => ["COLO", "XC", "CO-CO"].includes(x.product) && x.status !== "ceased")) {
    for (const site of new Set([s.aEnd, s.bEnd].filter((id) => id?.startsWith("CO-")))) {
      const key = `${s.client}|${site}`;
      presence.set(key, (presence.get(key) ?? 0) + (s.product === "COLO" ? 3 : 1));
    }
  }
  const pairs = [...presence].map(([key, w]) => [key.split("|"), w]);
  const out = [];
  const add = (rand, requestedAt, upcoming = false) => {
    const [client, site] = weighted(rand, pairs);
    const emergency = rand() < 0.06;
    const slotStartAt = emergency ? requestedAt + between(rand, 1, 3) * H : workingDayAt(addWorkingDays(requestedAt, 2 + Math.floor(rand() * 4)), 8 + Math.floor(rand() * 5));
    const rejected = !emergency && rand() < 0.06;
    const decidedAt = emergency ? requestedAt + between(rand, 10, 30) * 60_000 : addWorkingHours(requestedAt, between(rand, 1, 16));
    const outcome = rejected ? null : weighted(rand, [["Completed", 0.9], ["No-show", 0.04], ["Cancelled", 0.06]]);
    const visitor = people.technical(client, rand);
    out.push({
      id: null,
      client,
      contact: visitor?.name ?? null,
      contactKey: visitor?.key ?? null,
      site,
      siteName: SITE[site]?.name ?? site,
      purpose: emergency ? ACCESS_PURPOSES.at(-1) : pick(rand, ACCESS_PURPOSES.slice(0, -1)),
      visitors: 1 + Math.floor(rand() * 3),
      emergency,
      requestedAt,
      slotStartAt,
      slotEndAt: slotStartAt + Math.round(between(rand, 1.5, 5)) * H,
      decision: rejected ? "Rejected" : "Approved",
      decidedAt,
      decidedBy: emergency ? `${PACK.c_noc_manager?.name ?? "Duty NOC Manager"} (Duty NOC Manager)` : `${PACK.c_co_facilities?.name ?? "CO Facilities"} (Central Office Facilities)`,
      rejectReason: rejected ? pick(rand, REJECT_REASONS) : null,
      escort: "QNBN escort and permit to work",
      outcome,
      cancelledAt: outcome === "Cancelled" ? slotStartAt - between(rand, 3, 30) * H : null,
      escortLateMin: outcome === "Completed" && rand() < 0.05 ? Math.round(between(rand, 35, 80)) : 0,
      owner: "operations",
      upcoming,
    });
  };
  for (let day = 0; day < 90; day++) {
    const date = start + day * DAY;
    if (!isWorkingDay(date + 12 * H)) continue;
    const rand = rng(`access:${dohaDay(end)}:${day}`);
    const n = Math.floor(rand() * 2.6);
    for (let k = 0; k < n; k++) add(rand, dayAt(date, 8 + rand() * 8));
  }
  // Requests in the last day waiting for a decision, and visits booked for the coming days.
  const rand = rng(`access-next:${dohaDay(end)}`);
  for (let k = 0; k < 5; k++) add(rand, end - between(rand, 2, 30) * H, true);
  out.sort((a, b) => a.requestedAt - b.requestedAt);
  out.forEach((a, i) => (a.id = `AR-${dohaDay(end).slice(2, 4)}-${String(1001 + i).padStart(4, "0")}`));
  return out;
}

// ---------- claims against the contractors who damage QNBN's cables ----------
function buildClaims({ end, tickets, incidents, permits }) {
  const yy = dohaDay(end).slice(2, 4);
  const PERMIT = Object.fromEntries(permits.map((p) => [p.id, p]));
  const out = [];
  const add = (rand, { incident = null, ticket = null, permit, segment, damageAt, repairQar, creditsQar }) => {
    const p = PERMIT[permit];
    const investigationQar = Math.round(between(rand, 1500, 4200) / 50) * 50;
    const claimQar = Math.round(repairQar + creditsQar + investigationQar);
    const raisedAt = workingDayAt(damageAt + between(rand, 2, 6) * DAY, 10 + rand() * 4);
    const acknowledgedAt = rand() < 0.92 ? addWorkingDays(raisedAt, 3 + Math.floor(rand() * 7)) : null;
    const negotiatingAt = acknowledgedAt ? acknowledgedAt + between(rand, 5, 15) * DAY : null;
    const outcome = weighted(rand, [["Recovered in full", 0.45], ["Settled", 0.35], ["Rejected by the contractor", 0.1], ["Referred to legal", 0.1]]);
    const closedAt = negotiatingAt ? negotiatingAt + between(rand, 10, 45) * DAY : null;
    out.push({
      id: null,
      incident,
      ticket,
      permit,
      permitHolder: p?.holder ?? null,
      contractor: pick(rand, CONTRACTORS),
      segment,
      damageAt,
      raisedAt,
      evidence: ["RFTS and OTDR traces", "DAS vibration record at the cut", "Site photographs", `Dig permit ${permit}`],
      repairQar: Math.round(repairQar),
      creditsQar: Math.round(creditsQar),
      investigationQar,
      claimQar,
      acknowledgedAt,
      negotiatingAt,
      closedAt,
      outcome,
      recoveredQar: outcome === "Recovered in full" ? claimQar : outcome === "Settled" ? Math.round(claimQar * between(rand, 0.6, 0.9)) : 0,
      owner: "x_basel",
    });
  };
  for (const mi of incidents.filter((x) => x.permit)) {
    const rand = rng(`claim:${mi.id}`);
    add(rand, { incident: mi.id, permit: mi.permit, segment: mi.segment, damageAt: mi.openedAt, repairQar: mi.repairQar, creditsQar: mi.creditsQar ?? 0 });
  }
  for (const t of tickets.filter((x) => x.cause === "excavation" && !x.incident && x.status !== "open")) {
    const rand = rng(`claim:${t.id}`);
    const p = permits.find((x) => x.segment === t.segment && x.startsAt <= t.openedAt && x.endsAt >= t.openedAt);
    if (!p || rand() > 0.55) continue;
    add(rand, { ticket: t.id, permit: p.id, segment: t.segment, damageAt: t.openedAt, repairQar: between(rand, 6000, 22000), creditsQar: t.creditQar ?? 0 });
  }
  out.sort((a, b) => a.damageAt - b.damageAt);
  out.forEach((c, i) => (c.id = `DC-${yy}-${String(1 + i).padStart(3, "0")}`));
  return out;
}

// ---------- complaints from the clients' representatives (each one traced to the event behind it) ----------
const CHANNEL_MIX = {
  ops: [[COMPLAINT_CHANNELS[1], 0.36], [COMPLAINT_CHANNELS[3], 0.28], [COMPLAINT_CHANNELS[2], 0.2], [COMPLAINT_CHANNELS[0], 0.11], [COMPLAINT_CHANNELS[4], 0.05]],
  commercial: [[COMPLAINT_CHANNELS[1], 0.5], [COMPLAINT_CHANNELS[3], 0.3], [COMPLAINT_CHANNELS[0], 0.1], [COMPLAINT_CHANNELS[4], 0.1]],
  site: [[COMPLAINT_CHANNELS[2], 0.4], [COMPLAINT_CHANNELS[1], 0.4], [COMPLAINT_CHANNELS[0], 0.2]],
};
export const ROOT_CAUSES = {
  repair: ["Repair waited for a road-closure permit", "Splicing crew dispatched from the far side of the network", "Spare cable not on the van: a second trip to the depot", "Fault located late: no RFTS monitoring on that route"],
  repeat: ["Ageing splice closure taking in water", "Shallow duct section exposed to repeated digging", "Marginal splice loss left after an earlier repair", "Rodent activity in a shared duct"],
  delivery: ["Road-opening permit approved late by the authority", "Building access not ready at the client's premises", "Splicing crews diverted to a major incident", "Civil works found an undocumented duct blockage"],
  works: ["Notice issued late after a permit date moved", "Splicing took longer than planned on a congested closure", "Works brought forward for a utility diversion"],
  credit: ["Credit applied in the next billing period (cut-off on the 27th)", "Client counted calendar hours; the licence SLA counts working hours", "Credit raised against the wrong circuit ID"],
  billing: ["Payment received without a remittance advice and allocated first in, first out", "Invoice layout missing circuit IDs for one product family", "Statement produced before the last payment was posted"],
  access: ["Request did not meet the access procedure", "Escort reassigned to an emergency at another central office", "Clash with a maintenance window"],
  comms: ["First update missed the 30-minute target during a multi-client outage", "RFO waited for the contractor's statement", "Client's escalation contact out of date in QNBN's records"],
  account: ["Quotation waited for a feasibility survey", "Account review rescheduled during an incident", "Handover between account managers not communicated"],
  conduct: ["Crew did not follow the client's site rules", "Work area not cleaned at the end of the visit", "Subcontractor crew not briefed on the client's induction"],
};
export const RESOLUTIONS = {
  repair: "Shared the fault timeline and root cause, confirmed the service credit under the SLA annex and agreed a faster dispatch plan for this route.",
  repeat: "Replaced the failing splice closure, re-tested the route end to end with OTDR and quoted a diverse route for the circuit.",
  delivery: "Confirmed the new Ready for Use date, applied the supply compensation days and sent weekly progress updates until handover.",
  works: "Apologised, confirmed the client's circuits on their protection path and kept future works on this cable to the full notice period.",
  credit: "Reconciled the fault times with the client and confirmed the service credit on the next invoice.",
  billing: "Re-allocated the payment as the client instructed and issued a corrected statement of account.",
  access: "Booked a new visit with an escort and briefed the central office team on the access procedure.",
  comms: "Sent the reason for outage (RFO), added the client's NOC to the incident distribution list and agreed hourly updates on critical circuits.",
  account: "The account manager met the client, sent the quotation and agreed a fixed monthly review slot.",
  conduct: "Apologised, repaired the damage at QNBN's cost and briefed the contractor's crews on the client's site rules.",
};
const RESOLVE_BUCKETS = [[[0.4, 3], 0.3], [[3, 7], 0.32], [[7, 9.8], 0.18], [[10.5, 15], 0.11], [[15, 22], 0.06], [[22, 35], 0.03]];
const fmtH = (h) => `${round(h, 1)} hours`;
const qarText = (n) => `QAR ${Math.round(n).toLocaleString("en-US")}`;

/** A complaint's planned course: acknowledged, investigated, resolved and closed, escalated when it runs past its dates. */
export function planComplaint(rand, openedAt, severity, channel, fixed = {}) {
  const fast = severity === "Critical" || severity === "High";
  const ackHours = fixed.ackHours ?? (rand() < 0.94 ? between(rand, 0.2, fast ? 3 : 14) : between(rand, 25, 40));
  const acknowledgedAt = addWorkingHours(openedAt, ackHours);
  const investigatingAt = acknowledgedAt + between(rand, 0.5, fast ? 4 : 20) * H;
  const [lo, hi] = weighted(rand, RESOLVE_BUCKETS);
  const days = fixed.days ?? between(rand, lo, hi) * (fast ? 0.85 : 1);
  const resolvedAt = Math.max(investigatingAt + H, addWorkingHours(openedAt, days * 24));
  const awaitingClientAt = rand() < 0.22 ? investigatingAt + (resolvedAt - investigatingAt) * between(rand, 0.45, 0.8) : null;
  const escalations = [];
  if (channel === COMPLAINT_CHANNELS[5]) escalations.push({ level: 3, at: openedAt, to: ESCALATION[3] });
  if (days > COMPLAINT_RULES.resolveWorkingDays) escalations.push({ level: 1, at: addWorkingDays(openedAt, COMPLAINT_RULES.resolveWorkingDays), to: ESCALATION[1] });
  if (fast && days > COMPLAINT_RULES.resolveWorkingDays + COMPLAINT_RULES.escalateWorkingDays) escalations.push({ level: 2, at: addWorkingDays(openedAt, COMPLAINT_RULES.resolveWorkingDays + COMPLAINT_RULES.escalateWorkingDays), to: ESCALATION[2] });
  return { openedAt, ackDueAt: addWorkingHours(openedAt, COMPLAINT_RULES.ackWorkingHours), acknowledgedAt, investigatingAt, awaitingClientAt, resolveDueAt: addWorkingDays(openedAt, COMPLAINT_RULES.resolveWorkingDays), resolvedAt, closedAt: resolvedAt + between(rand, 1, 6) * DAY, escalations, plannedDays: round(days, 1) };
}

function buildComplaints({ start, end, net, services, orders, tickets, incidents, jobs, opportunities, invoices, works, access, people }) {
  const SERVICE = Object.fromEntries(services.map((s) => [s.id, s]));
  const TICKET = Object.fromEntries(tickets.map((t) => [t.id, t]));
  const ORDER = Object.fromEntries(orders.map((o) => [o.id, o]));
  const SEG = Object.fromEntries(net.segments.map((s) => [s.id, s]));
  const list = [];
  const last = new Map();
  const commercial = new Set(["billing", "credit", "account", "delivery"]);
  const add = (rand, f) => {
    if (!CLIENT[f.client] || f.openedAt < start || f.openedAt > end - 20 * 60_000) return null;
    const key = `${f.client}|${f.category}`;
    if (!f.force && last.has(key) && Math.abs(f.openedAt - last.get(key)) < 14 * DAY) return null;
    last.set(key, f.openedAt);
    const cat = COMPLAINT_CATEGORIES[f.category];
    const contact = f.contact ?? (commercial.has(f.category) ? people.commercial(f.client) : people.technical(f.client, rand));
    const channel = f.channel ?? weighted(rand, CHANNEL_MIX[commercial.has(f.category) ? "commercial" : ["access", "conduct"].includes(f.category) ? "site" : "ops"]);
    const plan = planComplaint(rand, f.openedAt, f.severity, channel, f.plan);
    const onTime = plan.resolvedAt <= plan.resolveDueAt;
    const c = {
      id: null,
      client: f.client,
      contact: contact?.name ?? null,
      contactKey: contact?.key ?? null,
      contactRole: contact?.role ?? null,
      channel,
      category: f.category,
      categoryLabel: cat.label,
      severity: f.severity,
      subject: f.subject,
      description: f.description,
      relatedType: f.relatedType ?? null,
      related: f.related ?? null,
      service: f.service ?? null,
      owner: cat.owner,
      ...plan,
      rootCause: pick(rand, ROOT_CAUSES[f.category]),
      resolution: RESOLUTIONS[f.category],
      compensation: f.compensation ?? null,
      compensationQar: f.compensationQar ?? 0,
      satisfaction: rand() < 0.15 ? null : onTime ? pick(rand, [4, 5, 5]) : pick(rand, [2, 3, 3, 4]),
    };
    list.push(c);
    return c;
  };
  const sevOf = (t) => (CLIENT[t.client]?.sla === "Critical" && t.priority === "P1" ? "Critical" : ["P1", "P2"].includes(t.priority) ? "High" : "Medium");
  const circuit = (id) => SERVICE[id]?.name ?? id;
  const repairComplaint = (t, rand, extra = {}) => {
    const working = SLA_PROFILES[t.slaProfile]?.working;
    const target = `${t.frtTargetHours} ${working ? "working " : ""}hours`;
    return {
      client: t.client,
      category: "repair",
      severity: sevOf(t),
      subject: t.breach ? `${t.id}: restored after ${fmtH(t.frtHours)} against a ${t.frtTargetHours}-hour target` : `${t.id}: ${fmtH(t.outageMin / 60)} to restore ${t.service}`,
      description: t.breach
        ? `${circuit(t.service)} (${t.service}) was down for ${fmtH(t.outageMin / 60)}. Our agreement promises repair within ${target}. Please send the root cause and confirm the service credit.`
        : `${circuit(t.service)} (${t.service}) was down for ${fmtH(t.outageMin / 60)}. That is inside the ${target} in our agreement, but far too long for this circuit. We want the root cause and a plan so it does not happen again.`,
      relatedType: "ticket",
      related: t.id,
      service: t.service,
      openedAt: t.restoredAt + between(rand, 2, 30) * H,
      compensation: t.creditQar ? `Service credit ${qarText(t.creditQar)} (SLA annex)` : null,
      compensationQar: t.creditQar ?? 0,
      ...extra,
    };
  };

  // Repairs that ran past the client's fault repair time, and long outages inside it.
  for (const t of tickets) {
    if (!t.outage || t.excused || t.status === "open") continue;
    const rand = rng(`cmp-repair:${t.id}`);
    const p = t.breach ? (t.incident ? 0.2 : CLIENT[t.client]?.sla === "Critical" ? 0.7 : 0.6) : !t.incident && t.frtHours >= 0.7 * t.frtTargetHours ? 0.2 : 0;
    if (rand() < p) add(rand, repairComplaint(t, rand));
  }
  // Major incidents: the clients hit hardest say they were not kept informed.
  for (const mi of incidents) {
    const rand = rng(`cmp-mi:${mi.id}`);
    const children = tickets.filter((t) => t.incident === mi.id).sort((a, b) => (b.mrcAffected ?? 0) - (a.mrcAffected ?? 0));
    for (const t of children.slice(0, 1 + Math.floor(rand() * 2))) {
      if (rand() > 0.8) continue;
      add(rand, { client: t.client, category: "comms", severity: "High", subject: `${mi.id}: no proactive updates during the outage`, description: `${t.serviceCount ?? 1} of our circuits were down for ${fmtH(mi.durationH)} when the ${SEG[mi.segment]?.name ?? mi.segment} cable was cut. Our NOC had to chase QNBN for updates and the reason for outage came late. We expect hourly updates on critical circuits.`, relatedType: "incident", related: mi.id, service: t.service, openedAt: mi.restoredAt + between(rand, 3, 40) * H });
    }
  }
  // Orders that missed their Ready for Use date.
  for (const o of orders) {
    if (!(o.delayDays > 0) || o.status === "cancelled") continue;
    const rand = rng(`cmp-order:${o.id}`);
    if (o.status !== "open" && rand() > 0.5) continue;
    const days = `${o.delayDays} working day${o.delayDays > 1 ? "s" : ""}`;
    add(rand, { client: o.client, category: "delivery", severity: SERVICE[o.service]?.criticality === "critical" || o.showcase ? "High" : "Medium", subject: `${o.id}: Ready for Use date missed by ${days}`, description: `${o.title} was committed for handover and is ${days} late. Our project plan depends on it. Please confirm a firm new date and the supply compensation under the SLA annex.`, relatedType: "order", related: o.id, service: o.service, openedAt: Math.min(end - between(rand, 3, 20) * H, o.committedAt + between(rand, 4, 30) * H), compensation: o.compensationDays ? `${o.compensationDays} days free of charge (supply delay)` : null, plan: o.status === "open" ? { ackHours: between(rand, 0.5, 2), days: between(rand, 4, 7) } : undefined });
  }
  // The same circuit failing again and again.
  const byService = new Map();
  for (const t of tickets) if (!["customer", "planned", "power"].includes(t.cause)) (byService.get(t.service) ?? byService.set(t.service, []).get(t.service)).push(t);
  for (const [sid, faults] of byService) {
    for (let i = 1; i < faults.length; i++) {
      const t = faults[i];
      if (t.openedAt - faults[i - 1].openedAt > 45 * DAY) continue;
      const rand = rng(`cmp-repeat:${t.id}`);
      if (rand() > 0.55) break;
      const recent = faults.filter((x) => x.openedAt <= t.openedAt && t.openedAt - x.openedAt <= 60 * DAY);
      add(rand, { client: t.client, category: "repeat", severity: "High", subject: `${sid}: ${recent.length} faults in ${Math.max(1, Math.round((t.openedAt - recent[0].openedAt) / DAY))} days`, description: `${circuit(sid)} has failed ${recent.length} times recently (${recent.map((x) => x.id).join(", ")}). Each repair is another splice. We need a permanent fix, such as a closure replacement or a diverse route.`, relatedType: "ticket", related: t.id, service: sid, openedAt: (t.restoredAt ?? t.openedAt + 6 * H) + between(rand, 2, 24) * H });
      break;
    }
  }
  // Planned works: short notice, or a window that overran and took a circuit down.
  for (const w of works) {
    const rand = rng(`cmp-works:${w.id}`);
    const where = w.segment ? (SEG[w.segment]?.name ?? w.segment) : w.site;
    if (w.outcome === "Overran" && w.ticket && TICKET[w.ticket]) {
      const t = TICKET[w.ticket];
      if (rand() > 0.3) continue;
      add(rand, { client: t.client, category: "works", severity: "High", subject: `${w.id}: planned works overran by ${w.overranMin} minutes`, description: `The ${w.type.toLowerCase()} on ${where} ran ${w.overranMin} minutes past the notified window and took our circuit ${t.service} down (${t.id}). Planned works should end on time or roll back.`, relatedType: "work", related: w.id, service: t.service, openedAt: (t.restoredAt ?? w.windowEndAt + 2 * H) + between(rand, 2, 10) * H });
    } else if (w.shortNotice && w.clients.length && w.outcome !== "Cancelled") {
      if (w.windowStartAt < end && rand() > 0.45) continue;
      const counts = new Map();
      for (const id of w.services) counts.set(SERVICE[id]?.client, (counts.get(SERVICE[id]?.client) ?? 0) + 1);
      const client = [...counts].filter(([id]) => id).sort((a, b) => b[1] - a[1])[0]?.[0];
      add(rand, { client, category: "works", severity: "Medium", subject: `${w.id}: only ${w.noticeWorkingDays} working days' notice`, description: `We were notified of the ${w.type.toLowerCase()} on ${where} with ${w.noticeWorkingDays} working days' notice; our change board needs ${MAINTENANCE_RULES.noticeWorkingDays}. ${counts.get(client)} of our circuits use that cable. Please move the window or confirm they stay on their protection path.`, relatedType: "work", related: w.id, openedAt: w.windowStartAt >= end ? Math.min(end - between(rand, 1, 6) * H, w.notifiedAt + between(rand, 2, 20) * H) : w.notifiedAt + between(rand, 2, 20) * H, force: w.windowStartAt >= end, plan: w.windowStartAt >= end ? { ackHours: between(rand, 0.5, 3), days: between(rand, 3, 6) } : undefined });
    }
  }
  // Service credits the client expected on the next invoice.
  for (const t of tickets.filter((x) => x.breach && x.creditQar > 0)) {
    const rand = rng(`cmp-credit:${t.id}`);
    if (rand() > 0.25) continue;
    const inv = invoices.find((i) => i.client === t.client && i.issuedAt > (t.restoredAt ?? t.openedAt));
    if (!inv) continue;
    add(rand, { client: t.client, category: "credit", severity: "Medium", subject: `Service credit for ${t.id} missing from ${inv.id}`, description: `We expected a credit of ${qarText(t.creditQar)} for ${t.id} on invoice ${inv.id}. It is missing, or lower than our calculation. Please confirm the credit and how the hours were counted.`, relatedType: "invoice", related: inv.id, service: t.service, openedAt: inv.issuedAt + between(rand, 2, 12) * DAY, compensation: `Service credit ${qarText(t.creditQar)} confirmed`, compensationQar: t.creditQar });
  }
  // Invoicing: payments allocated without a remittance advice, and invoices that do not identify the products.
  for (const inv of invoices) {
    for (const p of inv.payments) {
      if (p.remittance || p.at < start || p.at > end) continue;
      const rand = rng(`cmp-pay:${p.id}`);
      if (rand() > 0.3) continue;
      add(rand, { client: inv.client, category: "billing", severity: "Low", subject: `Payment ${p.id} allocated to an older invoice`, description: `We paid ${qarText(p.amount)} for ${inv.id}, but the statement shows it against an older invoice and ${inv.id} as unpaid. Please re-allocate it as we intended.`, relatedType: "invoice", related: inv.id, openedAt: p.at + between(rand, 5, 20) * DAY });
    }
    if (inv.issuedAt < start - 10 * DAY) continue;
    const rand = rng(`cmp-inv:${inv.id}`);
    if (rand() < 0.015) add(rand, { client: inv.client, category: "billing", severity: "Medium", subject: `${inv.id} does not list our circuit IDs`, description: `Invoice ${inv.id} shows totals by product family but not the circuit IDs, so our finance team cannot match it to our purchase orders. The framework agreement requires the invoice to identify the ordered products.`, relatedType: "invoice", related: inv.id, openedAt: inv.issuedAt + between(rand, 2, 9) * DAY });
  }
  // Central office access.
  for (const a of access) {
    const rand = rng(`cmp-ar:${a.id}`);
    if (a.decision === "Rejected" && rand() < 0.7) add(rand, { client: a.client, category: "access", severity: a.emergency ? "High" : "Medium", subject: `${a.id}: access to ${a.siteName} refused`, description: `Our engineers' visit to ${a.siteName} (${a.purpose.toLowerCase()}) was refused: "${a.rejectReason}". The work on our equipment is now delayed. We need access approved faster.`, relatedType: "access", related: a.id, openedAt: a.decidedAt + between(rand, 1, 20) * H });
    else if (a.escortLateMin && rand() < 0.7) add(rand, { client: a.client, category: "access", severity: "Medium", subject: `${a.id}: escort ${a.escortLateMin} minutes late at ${a.siteName}`, description: `Our team waited ${a.escortLateMin} minutes for the QNBN escort at ${a.siteName}, which cut into our approved window.`, relatedType: "access", related: a.id, openedAt: a.slotEndAt + between(rand, 1, 18) * H });
  }
  // Account management.
  const opps = opportunities.filter((o) => ["Propose", "Negotiate"].includes(o.stage));
  for (let k = 0; k < 6 && opps.length; k++) {
    const rand = rng(`cmp-acct:${k}`);
    const o = pick(rand, opps);
    const quote = k % 2 === 1;
    add(rand, { client: o.client, category: "account", severity: quote ? "Medium" : "Low", subject: quote ? `No reply to our quotation request: ${o.title.split(": ").slice(1).join(": ") || o.title}` : "Monthly service review cancelled twice", description: quote ? `We asked for a quotation for ${o.title.split(": ").slice(1).join(": ") || o.title} three weeks ago and have not received it. Our budget cycle closes soon.` : "Our monthly service review was cancelled twice at short notice. We need it to review open faults, forecasts and invoices as the agreement sets out.", relatedType: quote ? "opportunity" : null, related: quote ? o.id : null, openedAt: start + between(rand, 5, 86) * DAY });
  }
  // Field crews at the clients' premises.
  for (const j of jobs.filter((x) => x.kind === "order" && /survey|civil/i.test(x.type) && x.completedAt)) {
    const rand = rng(`cmp-job:${j.id}`);
    if (rand() > 0.03 || !ORDER[j.order]) continue;
    const [subject, description] = pick(rand, [
      ["Crew left our comms room untidy", `The ${j.crew} crew left cable offcuts and packaging in our comms room after the ${j.type.toLowerCase()} for ${j.order}.`],
      ["Ceiling tile damaged during the site survey", `A ceiling tile in our riser was broken during the ${j.type.toLowerCase()} for ${j.order}, and nobody reported it to our facilities team.`],
      ["Crew arrived without ID badges", `The crew that came for ${j.order} had no ID badges or permit to work, and our security had to hold them at the gate.`],
    ]);
    add(rand, { client: ORDER[j.order].client, category: "conduct", severity: pick(rand, ["Low", "Medium"]), subject, description, relatedType: "job", related: j.id, openedAt: j.completedAt + between(rand, 2, 30) * H });
  }
  // The last week always holds the service desk's current caseload: the longest recent outages, some still open.
  const recentFrom = end - 7 * DAY;
  const recentPool = tickets
    .filter((t) => t.outage && !t.excused && t.status !== "open" && !t.incident && t.restoredAt >= recentFrom - DAY && t.restoredAt < end - 3 * H && !list.some((c) => c.related === t.id))
    .sort((a, b) => b.outageMin - a.outageMin);
  for (const t of recentPool) {
    if (list.filter((c) => c.openedAt >= recentFrom).length >= 7) break;
    const rand = rng(`cmp-recent:${t.id}`);
    add(rand, repairComplaint(t, rand, { force: true, openedAt: Math.min(end - between(rand, 1, 10) * H, t.restoredAt + between(rand, 2, 20) * H), plan: { ackHours: between(rand, 0.3, 4), days: between(rand, 3, 9) } }));
  }
  list.sort((a, b) => a.openedAt - b.openedAt);
  // One complaint has run past its 10 working days and sits with senior management (the story the demo opens on).
  const stuck = list.filter((c) => ["repeat", "repair"].includes(c.category) && c.openedAt >= end - 22 * DAY && c.openedAt <= end - 15 * DAY && CLIENT[c.client]?.type === "Government").sort((a, b) => a.openedAt - b.openedAt)[0];
  if (stuck) Object.assign(stuck, planComplaint(rng(`cmp-stuck:${stuck.related}`), stuck.openedAt, stuck.severity, stuck.channel, { ackHours: 1.5, days: 26 }), { severity: "High" });
  // One complaint reached QNBN through the regulator.
  const viaCra = list.find((c) => c.severity === "Critical" && c.openedAt < end - 30 * DAY);
  if (viaCra) {
    viaCra.channel = COMPLAINT_CHANNELS[5];
    viaCra.escalations = [{ level: 3, at: viaCra.openedAt, to: ESCALATION[3] }, ...viaCra.escalations];
  }
  const yy = dohaDay(end).slice(2, 4);
  list.forEach((c, i) => (c.id = `CMP-${yy}-${String(301 + i).padStart(4, "0")}`));
  return list;
}

// ---------- service reviews (MSFA 12.1: forecasts, service levels and invoice discrepancies, at least monthly) ----------
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
function buildReviews({ end, services, tickets, orders, opportunities, complaints, invoices, people }) {
  const mrc = new Map();
  for (const s of services) if (s.status === "active") mrc.set(s.client, (mrc.get(s.client) ?? 0) + (s.mrc ?? 0));
  const ranked = [...mrc].sort((a, b) => b[1] - a[1]);
  const monthly = new Set(ranked.slice(0, 16).map(([id]) => id));
  const quarterly = new Set(ranked.slice(16).filter(([, v]) => v >= 100_000).map(([id]) => id));
  const anchor = new Date(end + 3 * H);
  const out = [];
  // Reviews held last month and this month, and next month's (scheduled); the network history covers their periods.
  for (let k = -1; k <= 1; k++) {
    const heldMonth = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + k, 1));
    const periodEnd = heldMonth.getTime() - 3 * H;
    const quarterEnd = heldMonth.getUTCMonth() % 3 === 0;
    for (const [clientId, value] of ranked) {
      const isMonthly = monthly.has(clientId);
      if (!isMonthly && !(quarterly.has(clientId) && quarterEnd)) continue;
      const c = CLIENT[clientId];
      const rand = rng(`review:${heldMonth.toISOString().slice(0, 7)}:${clientId}`);
      const from = Date.UTC(heldMonth.getUTCFullYear(), heldMonth.getUTCMonth() - (isMonthly ? 1 : 3), 1) - 3 * H;
      const periodKey = new Date(from + 3 * H).toISOString().slice(0, 7);
      const heldAt = workingDayAt(Date.UTC(heldMonth.getUTCFullYear(), heldMonth.getUTCMonth(), 5 + (hash(clientId) % 9)) - 3 * H, 10 + (hash(clientId) % 5));
      const held = heldAt <= end;
      const cutoff = Math.min(periodEnd, end);
      const tks = tickets.filter((t) => t.client === clientId && t.openedAt >= from && t.openedAt < cutoff);
      const outages = tks.filter((t) => t.outage && !t.excused && t.status !== "open");
      const breaches = outages.filter((t) => t.breach).length;
      const done = orders.filter((o) => o.client === clientId && o.status === "completed" && o.rfsAt >= from && o.rfsAt < cutoff);
      const live = services.filter((s) => s.client === clientId && activeAt(s, cutoff - DAY));
      const downMin = outages.reduce((sum, t) => sum + (t.outageMin ?? 0) * (t.serviceCount ?? 1), 0);
      const cmp = complaints.filter((x) => x.client === clientId && x.openedAt >= from && x.openedAt < cutoff);
      const openCmp = complaints.filter((x) => x.client === clientId && x.openedAt < heldAt && complaintOpen(x, heldAt));
      const overdue = invoices.filter((inv) => inv.client === clientId && inv.issuedAt < heldAt && /overdue/i.test(invoiceState(inv, heldAt).status));
      const pipeline = opportunities.filter((o) => o.client === clientId);
      const rep = people.representative(clientId);
      const mgr = accountManagerOf(c);
      const actions = [];
      if (breaches) actions.push(`QNBN to share the root cause of ${breaches} repair${breaches > 1 ? "s" : ""} past target and confirm the service credits`);
      if (openCmp.length) actions.push(`Close the open complaint${openCmp.length > 1 ? "s" : ""} ${openCmp.map((x) => x.id ?? "").filter(Boolean).join(", ") || "on the account"}`.trim());
      if (overdue.length) actions.push(`${c.short} to clear ${overdue.length} overdue invoice${overdue.length > 1 ? "s" : ""} (${qarText(overdue.reduce((s, inv) => s + invoiceState(inv, heldAt).balance, 0))})`);
      if (pipeline.length) actions.push(`Account manager to progress ${pipeline[0].title.split(": ").slice(1).join(": ") || pipeline[0].title} (${pipeline[0].stage})`);
      if (!actions.length) actions.push("No actions: every service level met");
      const quarter = `Q${Math.floor(new Date(from + 3 * H).getUTCMonth() / 3) + 1}`;
      out.push({
        id: isMonthly ? `SR-${periodKey.slice(2, 4)}${periodKey.slice(5, 7)}-${codeOf(clientId)}` : `SR-${periodKey.slice(2, 4)}${quarter}-${codeOf(clientId)}`,
        client: clientId,
        cadence: isMonthly ? "Monthly" : "Quarterly",
        period: isMonthly ? periodKey : `${quarter} ${periodKey.slice(0, 4)}`,
        periodStartAt: from,
        periodEndAt: periodEnd,
        heldAt,
        qnbnRepresentative: mgr.name,
        clientRepresentative: rep?.name ?? null,
        attendees: [`${mgr.name} (QNBN)`, rep?.name ? `${rep.name} (${c.short})` : null, c.sla === "Critical" ? `${PACK.c_noc_manager?.name ?? "Duty NOC Manager"} (QNBN NOC)` : null].filter(Boolean),
        monthlyValue: round(value),
        services: live.length,
        tickets: tks.length,
        outages: outages.length,
        breaches,
        r5OnTime: done.length ? round((done.filter((o) => o.onTime).length / done.length) * 100, 1) : null,
        r6WithinTarget: outages.length ? round(((outages.length - breaches) / outages.length) * 100, 1) : 100,
        availability: live.length ? round(100 - (downMin / (live.length * ((cutoff - from) / 60_000))) * 100, 3) : 100,
        creditsQar: round(tks.reduce((s, t) => s + (t.creditQar ?? 0), 0)),
        complaints: cmp.length,
        csat: held ? round(clamp(4.6 - 0.35 * breaches - 0.25 * cmp.length + between(rand, -0.3, 0.2), 2.2, 5), 1) : null,
        nps: held && quarterEnd ? Math.round(clamp(55 - 9 * breaches - 6 * cmp.length + between(rand, -12, 10), -40, 80)) : null,
        forecast: pipeline.length ? `${pipeline.reduce((s, o) => s + (o.connections ?? 1), 0)} new connections in the pipeline (${pipeline.map((o) => o.stage).join(", ")})` : "No new connections forecast",
        actions: held ? actions : [],
        owner: "concierge",
      });
    }
  }
  return out.sort((a, b) => a.heldAt - b.heldAt);
}

// ---------- everything together ----------
/** Records with real calendar dates (billing runs on the 27th; terms run from signature): never moved in time. */
export const FIXED_TYPES = ["agreements", "invoices", "disputes", "reviews"];
/** Records that move with the network's history (so it always ends yesterday). */
export const SHIFTED_TYPES = ["complaints", "works", "access", "claims"];
const isTimeKey = (k) => k === "at" || /(At|On)$/.test(k);
/** A record (and the records nested in it) moved by `shift` milliseconds. */
export function shiftDeep(value, shift) {
  if (Array.isArray(value)) return value.map((v) => shiftDeep(v, shift));
  if (!value || typeof value !== "object" || !shift) return value;
  const out = {};
  for (const [k, v] of Object.entries(value)) out[k] = typeof v === "number" && isTimeKey(k) ? v + shift : v && typeof v === "object" ? shiftDeep(v, shift) : v;
  return out;
}
/** A record with its times (nested ones too) as ISO strings, for the views, the AI and the APIs. */
export function isoDeep(value) {
  if (Array.isArray(value)) return value.map(isoDeep);
  if (!value || typeof value !== "object") return value;
  const out = {};
  for (const [k, v] of Object.entries(value)) out[k] = typeof v === "number" && isTimeKey(k) ? (Number.isFinite(v) ? new Date(v).toISOString() : null) : v && typeof v === "object" ? isoDeep(v) : v;
  return out;
}
/** A record with its ISO time strings (nested ones too) back as epoch milliseconds: the inverse of isoDeep. */
export function msDeep(value) {
  if (Array.isArray(value)) return value.map(msDeep);
  if (!value || typeof value !== "object") return value;
  const out = {};
  for (const [k, v] of Object.entries(value)) out[k] = typeof v === "string" && isTimeKey(k) && /^\d{4}-\d{2}-\d{2}T/.test(v) ? Date.parse(v) : v && typeof v === "object" ? msDeep(v) : v;
  return out;
}
/** Every payment, with its invoice. */
export const paymentsOf = (invoices) => invoices.flatMap((inv) => (inv.payments ?? []).map((p) => ({ ...p, invoice: inv.id, client: inv.client, period: inv.period })));

/** The commercial and client-service records for a generated base (see buildQnbn), their times in whole seconds. */
export function buildCommercial(base, { net }) {
  const people = peopleIndex(base.contacts);
  const agreements = buildAgreements({ ...base, people });
  const { invoices, disputes } = buildBilling({ ...base, people });
  const works = buildWorks({ ...base, net });
  const access = buildAccess({ ...base, net, people });
  const claims = buildClaims(base);
  const complaints = buildComplaints({ ...base, net, invoices, works, access, people });
  const reviews = buildReviews({ ...base, complaints, invoices, people });
  const out = { agreements, invoices, disputes, complaints, works, access, reviews, claims };
  return Object.fromEntries(Object.entries(out).map(([key, list]) => [key, list.map(wholeSeconds)]));
}
/** A record's times (nested ones too) rounded to the second: they go to ISO strings, Dataverse and Fabric unchanged. */
function wholeSeconds(value) {
  if (Array.isArray(value)) return value.map(wholeSeconds);
  if (!value || typeof value !== "object") return value;
  const out = {};
  for (const [k, v] of Object.entries(value)) out[k] = typeof v === "number" && isTimeKey(k) ? Math.round(v / 1000) * 1000 : v && typeof v === "object" ? wholeSeconds(v) : v;
  return out;
}
/** QNBN's network records (buildQnbn) with the commercial and client-service records on top. */
export function buildQnbnRecords(args) {
  const base = buildQnbn(args);
  return { ...base, ...buildCommercial(base, args) };
}
