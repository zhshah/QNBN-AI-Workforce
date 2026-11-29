// QNBN at run time: the business records of the Telecommunications edition (server/qnbn-data.js) kept current. The
// generated history is moved forward so it always ends yesterday (like the Fabric history), live changes are kept in
// data/qnbn.json (tickets and incidents opened by the network twin or the agents, orders moved on, services activated),
// faults in the queue get fixed and orders get delivered as time passes, and a cable cut on the twin becomes a major
// incident with one trouble ticket per client. The views, the agents' tools, Dynamics 365 and Fabric all read it here.
import { EventEmitter } from "node:events";
import path from "node:path";
import { NETWORK, networkAlong, networkRoute } from "./network-twin.js";
import { approvers } from "./approvers.js";
import { CAUSES, CLIENTS, DAY, dohaDay, dohaMidnight, frtDue, frtHours, H, km, onDefaultRules, ORDER_STAGES, percentText, PRODUCTS, QNBN_ANCHOR, quote, regionOf, round, serviceCredit, SLA, SLA_PROFILES, supplyCompensationDays, workingDaysBetween, addWorkingDays, addWorkingHours } from "./qnbn-data.js";
import { readJson, writeQueue } from "./store.js";
import { contactProfile, ESCALATION_LEVELS, profileOf } from "./qnbn-profiles.js";
import { accountFigures } from "./qnbn-d365-crm.js";
import { ACCESS_RULES, accessStatus, accountManagerOf, agentLabel, AGREEMENT_RULES, agreementStatus, agreementTerm, BILLING, billingRun, buildQnbnRecords, claimEvent, claimStatus, DISPUTE_EVENT, COMPLAINT_CATEGORIES, COMPLAINT_CHANNELS, COMPLAINT_RULES, complaintOpen, complaintStatus, DISPUTE_REASONS, disputeOpen, disputeStatus, ESCALATION, escalationOf, invoiceLines, invoiceState, isoDeep, MAINTENANCE_RULES, personOf, plannedPayments, reviewStatus, rng, settledInvoice, SEVERITIES, SHIFTED_TYPES, shiftDeep, workStatus } from "./qnbn-commercial.js";

// QNBN_FILE: a different file for the live changes (the tests use a temporary one).
const FILE = process.env.QNBN_FILE || path.join(import.meta.dirname, "..", "data", "qnbn.json");
const TICK_MS = 60_000;
const MAX_LIVE = 400;
const TIME_KEYS = ["activatedOn", "ceasedOn", "orderedAt", "committedAt", "rfsAt", "cancelledAt", "openedAt", "frtDueAt", "restoredAt", "expectedRestoreAt", "rfoSentAt", "startsAt", "endsAt", "dispatchedAt", "arrivedAt", "completedAt", "closeAt"];
const PRIORITY_RANK = { P1: 4, P2: 3, P3: 2, P4: 1 };
// Lookups by ID with no inherited entries: "constructor" or "__proto__" is no client, site, ticket or order.
const byId = (list) => Object.assign(Object.create(null), Object.fromEntries(list.map((x) => [x.id, x])));
const SITE = byId(NETWORK.sites);
const SEGMENT = byId(NETWORK.segments);
const CLIENT = byId(CLIENTS);
const iso = (ms) => (typeof ms === "number" && Number.isFinite(ms) ? new Date(ms).toISOString() : null);
const qar = (n) => `QAR ${Math.round(n).toLocaleString("en-US")}`;
const lower = (text) => String(text ?? "").toLowerCase();
const clip = (text, max) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, max);
// QNBN's order numbers (SO-yy-nnnn): an order placed in Dynamics 365 keeps the one it was given there.
export const ORDER_NUMBER = /^SO-\d{2}-\d{4,6}$/;
const SERVICE_CODE = { "P2P-2": "P2P", "P2P-1F": "P1F", "CO-CO": "COC", MBH: "MBH", "C2C-2": "C2C", C2NSE: "NSE", GPON: "GPN", COLO: "COL", XC: "XCN" };
/** When an order was placed (a time, or a date from the system it came from), never later than now; now when not given. */
function placedAt(value, now) {
  const ms = value instanceof Date ? value.getTime() : typeof value === "number" ? value : typeof value === "string" && value.trim() ? Date.parse(value) : NaN;
  return Number.isFinite(ms) ? Math.min(ms, now) : now;
}

function shifted(record, shift) {
  const out = { ...record };
  for (const key of TIME_KEYS) if (typeof out[key] === "number") out[key] += shift;
  if (Array.isArray(out.stages)) out.stages = out.stages.map((s) => ({ ...s, at: s.at + shift }));
  return out;
}
/** A record for the views and the AI: times as ISO strings. */
function publicRecord(record) {
  const out = { ...record };
  for (const key of TIME_KEYS) if (key in out) out[key] = iso(out[key]);
  if (Array.isArray(out.stages)) out.stages = out.stages.map((s) => ({ ...s, at: iso(s.at) }));
  return out;
}

// ---------- client service and commercial records as the views and the AI see them: nothing planned beyond now ----------
const past = (ms, now) => (typeof ms === "number" && ms <= now ? ms : null);
const clientOf = (x) => (CLIENT[x] ? CLIENT[x] : x ? (CLIENTS.find((c) => lower(c.name) === lower(x) || lower(c.short) === lower(x) || c.id === `ACC-${String(x).toUpperCase()}`) ?? CLIENTS.find((c) => lower(c.name).includes(lower(x)))) : null);
const tally = (list, key) => list.reduce((m, x) => ((m[x[key]] = (m[x[key]] ?? 0) + 1), m), {});
function complaintView(c, now = Date.now()) {
  const status = complaintStatus(c, now);
  const level = escalationOf(c, now);
  const done = ["Resolved", "Closed"].includes(status);
  const { plannedDays, ...rest } = c;
  return isoDeep({
    ...rest,
    acknowledgedAt: past(c.acknowledgedAt, now),
    investigatingAt: past(c.investigatingAt, now),
    awaitingClientAt: past(c.awaitingClientAt, now) && (status === "Awaiting client" || done) ? c.awaitingClientAt : null,
    resolvedAt: past(c.resolvedAt, now),
    closedAt: past(c.closedAt, now),
    escalations: (c.escalations ?? []).filter((e) => e.at <= now),
    rootCause: done || c.live ? (c.rootCause ?? null) : null,
    resolution: done ? (c.resolution ?? null) : null,
    compensation: done ? (c.compensation ?? null) : null,
    compensationQar: done ? (c.compensationQar ?? 0) : 0,
    satisfaction: status === "Closed" ? (c.satisfaction ?? null) : null,
    status,
    open: !done,
    escalation: level,
    escalationLabel: ESCALATION[level],
    ackLate: (past(c.acknowledgedAt, now) ?? now) > c.ackDueAt,
    overdue: !done && now > c.resolveDueAt,
    ageDays: round((now - c.openedAt) / DAY, 1),
    clientName: CLIENT[c.client]?.name,
    ownerName: agentLabel(c.owner),
  });
}
function disputeView(x, now = Date.now()) {
  const done = Boolean(x.resolvedAt && x.resolvedAt <= now);
  return isoDeep({ ...x, investigatingAt: past(x.investigatingAt, now), jointAt: past(x.jointAt, now), escalatedAt: past(x.escalatedAt, now), craAt: past(x.craAt, now), resolvedAt: past(x.resolvedAt, now), outcome: done ? x.outcome : null, creditAmount: done ? x.creditAmount : 0, creditNote: done ? x.creditNote : null, status: disputeStatus(x, now), open: !done, negotiationOverdue: !done && now > x.negotiationDueAt, clientName: CLIENT[x.client]?.name, ownerName: agentLabel(x.owner) });
}
function invoiceView(inv, now = Date.now(), withLines = true) {
  const st = invoiceState(inv, now);
  const disputed = inv.disputeNoticeAt && inv.disputeNoticeAt <= now;
  return isoDeep({ ...inv, lines: withLines ? inv.lines : undefined, payments: (inv.payments ?? []).filter((p) => p.at <= now), credited: st.credited, creditedAt: st.credited ? inv.creditedAt : null, creditNote: st.credited ? inv.creditNote : null, dispute: disputed ? inv.dispute : null, disputeAmount: disputed ? inv.disputeAmount : 0, disputeNoticeAt: disputed ? inv.disputeNoticeAt : null, disputeResolvedAt: past(inv.disputeResolvedAt, now), latePaymentCharge: st.balance <= 0.5 ? (inv.latePaymentCharge ?? 0) : 0, status: st.status, paid: st.paid, balance: st.balance, daysOverdue: st.daysOverdue, disputed: st.disputed, lastPaymentAt: st.lastPaymentAt, clientName: CLIENT[inv.client]?.name });
}
function workView(w, now = Date.now(), withServices = false) {
  const status = workStatus(w, now);
  const finished = ["Completed", "Overran", "Cancelled"].includes(status);
  // Before the clients are notified, the notice it will give is still a plan.
  const notified = w.notifiedAt <= now;
  return isoDeep({ ...w, services: withServices ? w.services : undefined, status, notifiedAt: notified ? w.notifiedAt : null, noticeWorkingDays: notified ? w.noticeWorkingDays : null, shortNotice: notified && Boolean(w.shortNotice), emergency: notified && Boolean(w.emergency), outcome: finished ? status : null, overranMin: status === "Overran" ? w.overranMin : 0, cancelledAt: past(w.cancelledAt, now), ticket: status === "Overran" ? w.ticket : null, upcoming: w.windowStartAt > now, startsInH: w.windowStartAt > now ? round((w.windowStartAt - now) / H, 1) : null, clientNames: (w.clients ?? []).slice(0, 12).map((id) => CLIENT[id]?.short ?? id) });
}
function accessView(a, now = Date.now()) {
  const status = accessStatus(a, now);
  const decided = Boolean(a.decidedAt && a.decidedAt <= now);
  // Who asked for it stays with the record (separation of duties when it is decided), not in what the views show.
  const { requester: _requester, ...rec } = a;
  return isoDeep({ ...rec, status, decision: decided ? a.decision : null, decidedAt: decided ? a.decidedAt : null, decidedBy: decided ? a.decidedBy : null, rejectReason: decided ? a.rejectReason : null, outcome: ["Completed", "No-show", "Cancelled"].includes(status) ? status : null, cancelledAt: past(a.cancelledAt, now), escortLateMin: status === "Completed" ? (a.escortLateMin ?? 0) : 0, clientName: CLIENT[a.client]?.name });
}
function claimView(c, now = Date.now()) {
  const closed = Boolean(c.closedAt && c.closedAt <= now);
  return isoDeep({ ...c, status: claimStatus(c, now), acknowledgedAt: past(c.acknowledgedAt, now), negotiatingAt: past(c.negotiatingAt, now), closedAt: past(c.closedAt, now), outcome: closed ? c.outcome : null, recoveredQar: closed ? c.recoveredQar : 0, ownerName: agentLabel(c.owner) });
}
function agreementView(a, now = Date.now()) {
  const term = a.type === "msfa" && a.commencedAt ? agreementTerm(a, now) : null;
  return isoDeep({ ...a, status: agreementStatus(a, now), ...(term ?? {}), daysToNotice: term ? Math.floor((term.noticeByAt - now) / DAY) : null, clientName: CLIENT[a.client]?.name });
}
function reviewView(r, now = Date.now()) {
  const status = reviewStatus(r, now);
  return isoDeep({ ...r, status, actions: status === "Held" ? r.actions : [], clientName: CLIENT[r.client]?.name });
}
const fail = (status, message) => Object.assign(new Error(message), { status });

/**
 * A person deciding an approval here (a credit note, a site visit) must be one of the designated approvers of its kind in
 * Access management › Approvers (or of the kind it follows) and never the person who asked; with nobody nominated, their
 * role decides (checked before, with the route's permission). `identity`: the person, when the caller knows them.
 */
function designatedOnly(identity, type, action, requester = null) {
  if (!identity) return;
  const verdict = approvers.mayDecide(identity, { type, requester });
  if (!verdict.ok) throw Object.assign(new Error(verdict.message), { status: 403, denied: true, action, reason: verdict.reason });
}

// The records whose status the tick follows (where they are in the data, and from when), and their status as one string.
const TRACKED = [
  ["complaint", "complaints", (r, now) => r.openedAt <= now],
  ["dispute", "disputes", (r, now) => r.noticeAt <= now],
  ["invoice", "invoices", (r, now) => r.issuedAt <= now && r.issuedAt > now - 150 * DAY],
  ["work", "works", (r, now) => r.notifiedAt <= now],
  ["access", "access", (r, now) => r.requestedAt <= now],
  ["claim", "claims", (r, now) => r.raisedAt <= now],
];
function trackedStatus(kind, r, now) {
  if (kind === "complaint") return `${complaintStatus(r, now)}|${escalationOf(r, now)}`;
  if (kind === "dispute") return disputeStatus(r, now);
  if (kind === "invoice") return invoiceState(r, now).status;
  if (kind === "work") return workStatus(r, now);
  if (kind === "access") return accessStatus(r, now);
  return claimStatus(r, now);
}
// The event a record sends when the tick first sees it (works notified, claims raised during the day).
const FIRST_EVENT = { complaint: "opened", dispute: "notified", invoice: "issued", work: "notified", access: "requested", claim: "raised" };

class Qnbn extends EventEmitter {
  #base = null;
  #day = null;
  #live = Qnbn.#empty();
  #statusBase = null;
  #statusDay = null;

  static #empty(seq = {}) {
    return { tickets: [], incidents: [], orders: [], complaints: [], disputes: [], access: [], invoices: [], overrides: { tickets: {}, orders: {}, services: {}, complaints: {}, disputes: {}, access: {}, works: {}, invoices: {} }, seq: { ticket: 30000, incident: 900, order: 7000, complaint: 900, dispute: 900, access: 5000, ...seq } };
  }
  #write = writeQueue(FILE, "qnbn");
  #timer = null;
  #twin = null;
  #cache = null;
  #version = 0;

  async load() {
    const data = await readJson(FILE);
    if (data?.version !== 1) return;
    const empty = Qnbn.#empty(data.live?.seq);
    this.#live = { ...empty, ...data.live, overrides: { ...empty.overrides, ...data.live?.overrides }, seq: empty.seq };
  }

  #save() {
    this.#version++;
    this.#cache = null;
    return this.#write(JSON.stringify({ version: 1, live: this.#live }, null, 1));
  }

  /** The generated records, moved so the history ends yesterday (rebuilt when the Doha day changes). */
  #generated() {
    const today = dohaDay(Date.now());
    if (this.#base && this.#day === today) return this.#base;
    // On QNBN's published rules: the history is what happened, whatever an administrator customizes in Admin › Processes.
    const raw = onDefaultRules(() => buildQnbnRecords({ net: NETWORK, route: networkRoute, along: networkAlong, anchor: QNBN_ANCHOR }));
    const shift = dohaMidnight(today) - raw.end;
    const move = (list) => list.map((r) => shifted(r, shift));
    this.#base = { ...raw, shift, start: raw.start + shift, end: raw.end + shift, services: move(raw.services), orders: move(raw.orders), tickets: move(raw.tickets), incidents: move(raw.incidents), permits: move(raw.permits), jobs: move(raw.jobs), opportunities: move(raw.opportunities) };
    // The service records move with the history; invoices, disputes, agreements and reviews keep their calendar dates.
    for (const key of SHIFTED_TYPES) this.#base[key] = raw[key].map((r) => shiftDeep(r, shift));
    // The queue the NOC is working is "now" whenever the app starts or the day turns, not at midnight.
    const intraday = Math.max(0, Date.now() - dohaMidnight(today) - 15 * 60_000);
    for (const t of this.#base.tickets) if (t.status === "open") for (const k of ["openedAt", "frtDueAt", "expectedRestoreAt"]) if (typeof t[k] === "number") t[k] += intraday;
    for (const j of this.#base.jobs) if (j.status !== "done") for (const k of ["dispatchedAt", "arrivedAt"]) if (typeof j[k] === "number") j[k] += intraday;
    this.#day = today;
    this.#cache = null;
    return this.#base;
  }

  /** Everything, with the live changes applied (cached until something changes or the minute turns). */
  #all() {
    const minute = Math.floor(Date.now() / 60_000);
    if (this.#cache?.minute === minute && this.#cache.version === this.#version && this.#cache.day === this.#day) return this.#cache.data;
    const g = this.#generated();
    const o = this.#live.overrides;
    const apply = (list, map) => list.map((r) => (map[r.id] ? { ...r, ...map[r.id] } : r));
    // A change to a generated record keeps the times it was made at, while the history slides forward every day (and the
    // open queue to when the app started): one that would now put a repair before its fault, or a delivery before its
    // order, was made for an earlier day's record and is set aside (the record is then worked again in today's queue).
    const fits = (r, x, from, to) => typeof x?.[to] !== "number" || typeof r[from] !== "number" || x[to] >= r[from];
    const applyFitting = (list, map, from, to) => list.map((r) => (map[r.id] && fits(r, map[r.id], from, to) ? { ...r, ...map[r.id] } : r));
    const staleServices = new Set(g.orders.filter((x) => x.service && o.orders[x.id] && !fits(x, o.orders[x.id], "orderedAt", "rfsAt")).map((x) => x.service));
    const serviceOverrides = staleServices.size ? Object.fromEntries(Object.entries(o.services).filter(([id]) => !staleServices.has(id))) : o.services;
    // A billing run raised live for a month the generated history now covers (the history moved forward) is superseded.
    const lastPeriod = g.invoices.at(-1)?.period ?? "";
    const liveInvoices = this.#live.invoices.filter((i) => !lastPeriod || String(i.period) > lastPeriod);
    const data = {
      ...g,
      services: [...apply(g.services, serviceOverrides), ...this.#live.orders.filter((x) => x.newService).map((x) => ({ ...x.newService, ...(o.services[x.newService.id] ?? {}) }))],
      orders: [...applyFitting(g.orders, o.orders, "orderedAt", "rfsAt"), ...apply(this.#live.orders, o.orders)],
      tickets: [...applyFitting(g.tickets, o.tickets, "openedAt", "restoredAt"), ...apply(this.#live.tickets, o.tickets)],
      incidents: [...g.incidents, ...this.#live.incidents],
      complaints: [...apply(g.complaints, o.complaints), ...apply(this.#live.complaints, o.complaints)],
      disputes: [...apply(g.disputes, o.disputes), ...apply(this.#live.disputes, o.disputes)],
      invoices: [...apply(g.invoices, o.invoices), ...apply(liveInvoices, o.invoices)],
      access: [...apply(g.access, o.access), ...apply(this.#live.access, o.access)],
      works: apply(g.works, o.works),
    };
    for (const key of ["complaint", "dispute", "invoice", "agreement", "work", "review", "claim"]) data[key] = byId(data[`${key}s`] ?? []);
    data.accessById = byId(data.access);
    data.service = byId(data.services);
    data.ticket = byId(data.tickets);
    data.order = byId(data.orders);
    this.#cache = { minute, version: this.#version, day: this.#day, data };
    return data;
  }

  start() {
    if (this.#timer) return;
    this.#generated();
    this.#timer = setInterval(() => this.#progress(), TICK_MS);
    this.#timer.unref?.();
    setTimeout(() => this.#progress(), 5_000).unref?.();
  }

  /** Time passes: faults in the queue get fixed when their crew finishes, and orders are delivered on their date. */
  #progress() {
    const now = Date.now();
    const d = this.#all();
    let changed = false;
    for (const t of d.tickets) {
      if (t.status !== "open" || t.live || !t.expectedRestoreAt || t.expectedRestoreAt > now) continue;
      this.#live.overrides.tickets[t.id] = this.#resolution(t, t.expectedRestoreAt, t.resolutionPlanned ?? null);
      changed = true;
      this.emit("ticket", { type: "resolved", ticket: this.ticket(t.id) });
    }
    // A ticket a demo story opened and left open (its mission ended before the repair) is closed a day later, restored
    // within its repair time, so the NOC's queue never carries one from an earlier day. A major incident's tickets close
    // with their incident.
    const openIncidents = new Set(this.#live.incidents.filter((i) => i.status === "open").map((i) => i.id));
    for (const t of this.#live.tickets) {
      if (t.status !== "open" || !(now - t.openedAt > DAY) || (t.incident && openIncidents.has(t.incident))) continue;
      const due = Number.isFinite(t.frtDueAt) ? t.frtDueAt : t.openedAt + 4 * H;
      const restored = Math.max(t.openedAt + 30 * 60_000, Math.min(due - 30 * 60_000, t.openedAt + 4 * H));
      Object.assign(t, this.#resolution(t, restored, "Restored by the field team and verified with an OTDR test."), { resolvedBy: "NOC queue review" });
      changed = true;
      this.emit("ticket", { type: "resolved", ticket: publicRecord(t) });
    }
    for (const x of d.orders) {
      if (x.status !== "open" || x.showcase || x.live || x.committedAt > now - 6 * H) continue;
      this.#live.overrides.orders[x.id] = { status: "completed", stage: "Handover", rfsAt: x.committedAt, supplyDays: x.targetDays, delayDays: 0, onTime: true, stages: [...(x.stages ?? []), { stage: "Handover", at: x.committedAt }] };
      if (x.service) this.#live.overrides.services[x.service] = { status: "active", activatedOn: x.committedAt };
      changed = true;
      this.emit("order", { type: "completed", order: this.order(x.id) });
    }
    if (this.#billingCatchUp(now)) changed = true;
    this.#transitions(now);
    if (changed) {
      this.#save().catch(() => {});
      this.emit("change");
    }
  }

  /** The fields of a ticket restored at `restoredMs`: repair time in the SLA's clock, breach and credits. */
  #resolution(t, restoredMs, resolution) {
    const d = this.#all();
    const services = (t.services ?? [t.service]).map((id) => d.service[id]).filter(Boolean);
    const lead = services[0] ?? d.service[t.service];
    const frt = frtHours(t.openedAt, restoredMs, t.slaProfile ?? lead?.sla ?? "Standard");
    const target = SLA_PROFILES[t.slaProfile ?? lead?.sla ?? "Standard"].frtHours;
    let credits = 0;
    if (t.outage && !t.excused) for (const s of services) credits += serviceCredit(s.mrc, Math.max(0, frtHours(t.openedAt, restoredMs, s.sla) - SLA_PROFILES[s.sla].frtHours)).amount;
    return { status: "resolved", restoredAt: restoredMs, resolution: resolution ?? t.resolution ?? "Restored and verified with an OTDR test.", frtHours: round(frt, 2), frtTargetHours: target, breach: credits > 0, hoursOver: round(Math.max(0, frt - target), 2), creditQar: credits };
  }
  // ---------- reading ----------

  get ready() {
    return Boolean(this.#base);
  }

  #ticketsIn(from, to) {
    return this.#all().tickets.filter((t) => t.openedAt >= from && t.openedAt < to);
  }

  /**
   * The last `days` Doha days, ending yesterday, as the home page's 30-day chart shows them when Microsoft Fabric cannot
   * be read: faults opened (by priority), faults repaired and how many inside the SLA, the mean repair time,
   * availability, service credits, major incidents and orders delivered.
   */
  daily({ days = 30 } = {}) {
    const d = this.#all();
    const today = dohaMidnight(dohaDay(Date.now()));
    const active = d.services.filter((s) => s.status === "active");
    const out = [];
    for (let i = days; i >= 1; i -= 1) {
      const from = today - i * DAY;
      const to = from + DAY;
      const opened = d.tickets.filter((t) => t.openedAt >= from && t.openedAt < to);
      const repaired = d.tickets.filter((t) => t.status === "resolved" && t.outage && !t.excused && t.restoredAt >= from && t.restoredAt < to);
      const count = (p) => opened.filter((t) => t.priority === p).length;
      out.push({
        date: dohaDay(from + 12 * H),
        faults: opened.length,
        p1: count("P1"),
        p2: count("P2"),
        p3: count("P3"),
        p4: count("P4"),
        repaired: repaired.length,
        withinSlaPct: repaired.length ? round((100 * repaired.filter((t) => !t.breach).length) / repaired.length, 1) : null,
        mttrH: repaired.length ? round(repaired.reduce((sum, t) => sum + (t.frtHours ?? 0), 0) / repaired.length, 1) : null,
        availabilityPct: this.#availability(active, from, to),
        creditsQar: round(repaired.reduce((sum, t) => sum + (t.creditQar ?? 0), 0)),
        majors: d.incidents.filter((x) => x.openedAt >= from && x.openedAt < to).length,
        delivered: d.orders.filter((o) => o.status === "completed" && o.rfsAt >= from && o.rfsAt < to).length,
      });
    }
    return out;
  }

  /** The last `hours` hours (the current one last): faults reported, and those that took a service down. */
  hourly({ hours = 24 } = {}) {
    const d = this.#all();
    const end = Math.floor(Date.now() / H) * H + H;
    return Array.from({ length: hours }, (_, k) => {
      const from = end - (hours - k) * H;
      const opened = d.tickets.filter((t) => t.openedAt >= from && t.openedAt < from + H);
      return { at: iso(from), faults: opened.length, outages: opened.filter((t) => t.outage).length };
    });
  }

  /** Availability over a window: 1 − outage minutes / service minutes (excused faults on the client's side left out). */
  #availability(services, from, to) {
    const d = this.#all();
    const ids = new Set(services.map((s) => s.id));
    let outage = 0;
    for (const t of d.tickets) {
      if (!t.outage || t.excused || t.openedAt >= to) continue;
      const end = t.restoredAt ?? Date.now();
      if (end <= from) continue;
      const hit = (t.services ?? [t.service]).filter((id) => ids.has(id)).length;
      outage += hit * (Math.min(end, to) - Math.max(t.openedAt, from));
    }
    const total = services.length * (to - from);
    return total ? round(100 - (outage / total) * 100, 3) : 100;
  }

  /** The regulator's quality of service for a period: R5 supply time (ready-for-service orders) and R6 fault repair time. */
  qos({ from = null, to = null } = {}) {
    const d = this.#all();
    const now = Date.now();
    const start = from ?? dohaMidnight(`${dohaDay(now).slice(0, 4)}-${String(Math.floor((Number(dohaDay(now).slice(5, 7)) - 1) / 3) * 3 + 1).padStart(2, "0")}-01`);
    const end = to ?? now;
    const supplied = d.orders.filter((o) => o.status === "completed" && o.rfsBuilding && o.rfsAt >= start && o.rfsAt < end);
    const supplyDays = (o) => o.supplyDays ?? workingDaysBetween(o.orderedAt, o.rfsAt);
    const r5 = supplied.length ? supplied.filter((o) => supplyDays(o) <= SLA.supplyWorkingDays).length / supplied.length : null;
    const r5b = supplied.length ? supplied.filter((o) => supplyDays(o) <= SLA.supplyWorkingDays2).length / supplied.length : null;
    const repaired = d.tickets.filter((t) => t.status === "resolved" && t.outage && !t.excused && t.restoredAt >= start && t.restoredAt < end);
    const within = (hours) => repaired.filter((t) => (t.slaProfile === "Standard" ? t.frtHours : frtHours(t.openedAt, t.restoredAt, "Standard")) < hours).length / (repaired.length || 1);
    const active = d.services.filter((s) => s.status === "active");
    return {
      from: iso(start),
      to: iso(end),
      r5: { name: "R5 Supply time", target: SLA.supplyTarget, value: r5 === null ? null : round(r5, 4), target2: SLA.supplyTarget2, value2: r5b === null ? null : round(r5b, 4), orders: supplied.length, late: supplied.filter((o) => !o.onTime).length, rule: `Connections to a ready-for-service building supplied within ${SLA.supplyWorkingDays} working days (${percentText(SLA.supplyTarget)}) and within a further ${SLA.supplyWorkingDays2 - SLA.supplyWorkingDays} (${percentText(SLA.supplyTarget2)})` },
      r6: { name: "R6 Fault repair time", target: SLA.frtTarget, value: repaired.length ? round(within(SLA.frtWorkingHours), 4) : null, target2: SLA.frtTarget2, value2: repaired.length ? round(within(SLA.frtWorkingHours2), 4) : null, faults: repaired.length, rule: `Faults repaired in under ${SLA.frtWorkingHours} working hours (${percentText(SLA.frtTarget)}) and ${SLA.frtWorkingHours2} working hours (${percentText(SLA.frtTarget2)})` },
      contractual: { breaches: repaired.filter((t) => t.breach).length, creditsQar: repaired.reduce((sum, t) => sum + (t.creditQar ?? 0), 0), compensationDays: supplied.reduce((sum, o) => sum + (o.compensationDays ?? 0), 0) },
      availability: this.#availability(active, start, end),
      source: SLA.source,
    };
  }

  /** The network-operations picture for the home page and the AI. */
  overview() {
    const d = this.#all();
    const now = Date.now();
    const active = d.services.filter((s) => s.status === "active");
    const open = d.tickets.filter((t) => t.status === "open");
    const openOrders = d.orders.filter((o) => o.status === "open");
    const last30 = now - 30 * DAY;
    const byPriority = Object.fromEntries(["P1", "P2", "P3", "P4"].map((p) => [p, open.filter((t) => t.priority === p).length]));
    const causes = {};
    for (const t of this.#ticketsIn(now - 90 * DAY, now)) causes[t.cause] = (causes[t.cause] ?? 0) + 1;
    const products = {};
    for (const s of active) products[s.product] = { services: (products[s.product]?.services ?? 0) + 1, mrc: (products[s.product]?.mrc ?? 0) + s.mrc };
    const exposure = open.filter((t) => t.outage && !t.excused).reduce((sum, t) => sum + (t.services ?? [t.service]).reduce((s2, id) => s2 + Math.round((d.service[id]?.mrc ?? 0) * 0.1), 0), 0);
    return {
      at: iso(now),
      services: { active: active.length, pending: d.services.filter((s) => s.status === "pending").length, ceased90: d.services.filter((s) => s.status === "ceased").length, protected: active.filter((s) => s.protection?.length).length, critical: active.filter((s) => s.criticality === "critical").length },
      clients: CLIENTS.length,
      mrcQar: active.reduce((sum, s) => sum + s.mrc, 0),
      availability30: this.#availability(active, last30, now),
      qos: this.qos({ from: now - 90 * DAY, to: now }),
      tickets: { open: open.length, byPriority, breachingSoon: open.filter((t) => t.outage && !t.excused && t.frtDueAt && t.frtDueAt > now && t.frtDueAt - now < 2 * H).length, overdue: open.filter((t) => t.outage && !t.excused && t.frtDueAt && t.frtDueAt <= now).length, last24h: d.tickets.filter((t) => t.openedAt > now - DAY).length, exposureQar: exposure },
      orders: { open: openOrders.length, atRisk: openOrders.filter((o) => o.atRisk || o.committedAt < now).length, pipelineQar: openOrders.reduce((sum, o) => sum + (o.quoteQar ?? 0), 0), delivered90: d.orders.filter((o) => o.status === "completed" && o.rfsAt > now - 90 * DAY).length },
      incidents90: d.incidents.filter((i) => i.openedAt > now - 90 * DAY).length,
      permits: { active: d.permits.filter((p) => p.startsAt <= now && p.endsAt > now).length, highRisk: d.permits.filter((p) => p.startsAt <= now && p.endsAt > now && p.risk >= 0.7).length },
      causes90: Object.entries(causes).sort((a, b) => b[1] - a[1]).map(([cause, count]) => ({ cause, label: CAUSES[cause], count })),
      products: Object.entries(products).map(([product, v]) => ({ product, name: PRODUCTS[product].name, ...v })).sort((a, b) => b.mrc - a.mrc),
      topClients: CLIENTS.map((c) => ({ id: c.id, name: c.name, sector: c.sector, mrc: active.filter((s) => s.client === c.id).reduce((sum, s) => sum + s.mrc, 0) })).sort((a, b) => b.mrc - a.mrc).slice(0, 8),
      clientService: this.#serviceDesk(now),
    };
  }

  #clientSummary(c, d, now = Date.now()) {
    const mine = d.services.filter((s) => s.client === c.id);
    const active = mine.filter((s) => s.status === "active");
    const open = d.tickets.filter((t) => t.client === c.id && t.status === "open");
    const owed = d.invoices.filter((i) => i.client === c.id && i.issuedAt <= now).map((i) => invoiceState(i, now));
    const service = { openComplaints: d.complaints.filter((x) => x.client === c.id && x.openedAt <= now && complaintOpen(x, now)).length, overdueQar: round(owed.filter((x) => x.daysOverdue > 0).reduce((sum, x) => sum + x.balance, 0)), outstandingQar: round(owed.reduce((sum, x) => sum + x.balance, 0)), accountManager: accountManagerOf(c).name };
    return { ...service, id: c.id, name: c.name, short: c.short, sector: c.sector, type: c.type, sla: c.sla, slaLabel: SLA_PROFILES[c.sla].label, since: c.since, contact: c.contact, services: active.length, pending: mine.filter((s) => s.status === "pending").length, mrcQar: active.reduce((sum, s) => sum + s.mrc, 0), openTickets: open.length, p1: open.filter((t) => t.priority === "P1").length, openOrders: d.orders.filter((o) => o.client === c.id && o.status === "open").length, availability30: this.#availability(active, now - 30 * DAY, now), critical: active.filter((s) => s.criticality === "critical").length };
  }

  clients({ q = "", sector = "" } = {}) {
    const d = this.#all();
    const now = Date.now();
    const words = lower(q);
    return CLIENTS.filter((c) => (!sector || c.sector === sector) && (!words || lower(`${c.name} ${c.short} ${c.sector} ${c.type}`).includes(words))).map((c) => this.#clientSummary(c, d, now)).sort((a, b) => b.mrcQar - a.mrcQar);
  }

  /** The figures Dynamics 365 shows on a client's account (server/qnbn-d365-crm.js), from the live records. */
  crmFigures(id) {
    const c = CLIENT[id];
    return c ? accountFigures(c, this.#all(), Date.now(), { siteName: (s) => SITE[s]?.name ?? s }) : null;
  }

  /** A client's people as the records hold them (its pack representative by key, the others generated). */
  contactsOf(clientId) {
    return this.#all().contacts.filter((p) => p.client === clientId);
  }

  /** One client person by their record ID (CT-…, or a pack representative's key). */
  contactById(id) {
    return this.#all().contacts.find((p) => p.id === id) ?? null;
  }

  /** A client 360: services by product, tickets, orders, incidents, people, revenue and SLA. */
  client(id) {
    const c = CLIENT[id] ?? CLIENTS.find((x) => lower(x.name) === lower(id) || lower(x.short) === lower(id) || x.contact === id);
    if (!c) return null;
    const d = this.#all();
    const now = Date.now();
    const mine = d.services.filter((s) => s.client === c.id);
    const byProduct = {};
    for (const s of mine.filter((x) => x.status === "active")) byProduct[s.product] = { product: s.product, name: PRODUCTS[s.product].name, services: (byProduct[s.product]?.services ?? 0) + 1, mrc: (byProduct[s.product]?.mrc ?? 0) + s.mrc };
    const tickets = d.tickets.filter((t) => t.client === c.id);
    return {
      ...this.#clientSummary(c, d, now),
      domain: c.domain,
      sites: c.sites.map((s) => ({ id: s, name: SITE[s]?.name ?? s })),
      products: Object.values(byProduct).sort((a, b) => b.mrc - a.mrc),
      servicesList: mine.slice(0, 400).map((s) => publicRecord({ id: s.id, name: s.name, product: s.product, status: s.status, criticality: s.criticality, sla: s.sla, mrc: s.mrc, distanceKm: s.distanceKm, protected: Boolean(s.protection?.length), region: s.region, activatedOn: s.activatedOn })),
      tickets: tickets.slice(-40).reverse().map(publicRecord),
      orders: d.orders.filter((o) => o.client === c.id).slice(-25).reverse().map(publicRecord),
      incidents: d.incidents.filter((i) => i.clientIds?.includes(c.id)).map(publicRecord),
      profile: profileOf(c.id, c),
      contacts: d.contacts.filter((p) => p.client === c.id).map((p) => {
        const person = p.fromPack ? { ...p, name: personOf(p).name, role: personOf(p).role } : p;
        const cp = contactProfile({ role: person.role ?? "", primary: Boolean(p.primary), client: c.id });
        return { ...person, crmRole: cp.role, department: cp.department, escalation: ESCALATION_LEVELS[cp.level - 1], signatory: cp.signatory, portalUser: cp.portalUser, preferred: cp.preferred, language: cp.language };
      }),
      opportunities: d.opportunities.filter((o) => o.client === c.id).map(publicRecord),
      revenue: this.revenue({ client: c.id, months: 12 }),
      complaints: d.complaints.filter((x) => x.client === c.id && x.openedAt <= now).slice(-20).reverse().map((x) => complaintView(x, now)),
      billing: this.billing({ client: c.id }),
      invoices: d.invoices.filter((i) => i.client === c.id && i.issuedAt <= now).slice(-6).reverse().map((i) => invoiceView(i, now, false)),
      disputes: d.disputes.filter((x) => x.client === c.id && x.noticeAt <= now).slice(-6).reverse().map((x) => disputeView(x, now)),
      agreements: d.agreements.filter((a) => a.client === c.id).map((a) => agreementView(a, now)),
      works: d.works.filter((w) => w.clients.includes(c.id) && w.windowStartAt > now - 2 * DAY && w.windowStartAt < now + 21 * DAY).map((w) => workView(w, now)),
      access: d.access.filter((a) => a.client === c.id && a.requestedAt <= now).slice(-8).reverse().map((a) => accessView(a, now)),
      reviews: d.reviews.filter((r) => r.client === c.id).map((r) => reviewView(r, now)).reverse(),
      sla: { ...SLA_PROFILES[c.sla], profile: c.sla, credits90: tickets.filter((t) => t.openedAt > now - 90 * DAY).reduce((sum, t) => sum + (t.creditQar ?? 0), 0), breaches90: tickets.filter((t) => t.breach && t.openedAt > now - 90 * DAY).length, frt90: tickets.filter((t) => t.status === "resolved" && t.outage && !t.excused && t.openedAt > now - 90 * DAY).length },
    };
  }

  services({ client = "", product = "", status = "", segment = "", q = "", criticality = "", limit = 200 } = {}) {
    const words = lower(q);
    const list = this.#all().services.filter((s) => (!client || s.client === client) && (!product || s.product === product) && (!status || s.status === status) && (!criticality || s.criticality === criticality) && (!segment || s.path?.includes(segment) || s.protection?.includes(segment)) && (!words || lower(`${s.id} ${s.name} ${CLIENT[s.client]?.name}`).includes(words)));
    return { total: list.length, items: list.slice(0, limit).map((s) => publicRecord({ ...s, clientName: CLIENT[s.client]?.name })) };
  }

  service(id) {
    const d = this.#all();
    const s = d.service[id];
    if (!s) return null;
    const now = Date.now();
    return publicRecord({ ...s, clientName: CLIENT[s.client]?.name, productName: PRODUCTS[s.product].name, tariff: PRODUCTS[s.product].tariff, slaLabel: SLA_PROFILES[s.sla].label, aEndName: SITE[s.aEnd]?.name ?? s.aEnd, bEndName: SITE[s.bEnd]?.name ?? s.bEnd, pathNames: (s.path ?? []).map((x) => SEGMENT[x]?.name ?? x), protectionNames: (s.protection ?? []).map((x) => SEGMENT[x]?.name ?? x), availability90: this.#availability([s], now - 90 * DAY, now), tickets: d.tickets.filter((t) => t.service === s.id || t.services?.includes(s.id)).slice(-10).map(publicRecord) });
  }

  orders({ status = "", stage = "", client = "", limit = 200 } = {}) {
    const list = this.#all().orders.filter((o) => (!status || o.status === status) && (!stage || o.stage === stage) && (!client || o.client === client));
    return { total: list.length, items: list.slice(-limit).reverse().map((o) => publicRecord({ ...o, clientName: CLIENT[o.client]?.name })) };
  }

  order(id) {
    const o = this.#all().order[id];
    return o ? publicRecord({ ...o, clientName: CLIENT[o.client]?.name, productName: PRODUCTS[o.product]?.name, stagesAll: ORDER_STAGES.filter((s) => !o.rfsBuilding || !["Permits", "Civil works"].includes(s)) }) : null;
  }

  tickets({ status = "", priority = "", client = "", incident = "", days = 0, limit = 200 } = {}) {
    const since = days ? Date.now() - days * DAY : 0;
    const list = this.#all().tickets.filter((t) => (!status || t.status === status) && (!priority || t.priority === priority) && (!client || t.client === client) && (!incident || t.incident === incident) && t.openedAt >= since);
    list.sort((a, b) => (a.status === "open") - (b.status === "open") || a.openedAt - b.openedAt);
    return { total: list.length, items: list.slice(-limit).reverse().map((t) => publicRecord({ ...t, clientName: CLIENT[t.client]?.name })) };
  }

  ticket(id) {
    const t = this.#all().ticket[id];
    return t ? publicRecord({ ...t, clientName: CLIENT[t.client]?.name, slaLabel: SLA_PROFILES[t.slaProfile]?.label }) : null;
  }

  incidents() {
    return this.#all().incidents.slice().reverse().map(publicRecord);
  }

  permits({ state = "" } = {}) {
    const now = Date.now();
    return this.#all()
      .permits.map((p) => ({ ...p, state: p.endsAt < now ? "closed" : p.startsAt > now ? "upcoming" : "active" }))
      .filter((p) => !state || p.state === state)
      .map(publicRecord);
  }

  jobs({ status = "", days = 7 } = {}) {
    const since = Date.now() - days * DAY;
    return this.#all().jobs.filter((j) => j.dispatchedAt >= since && (!status || j.status === status)).map(publicRecord);
  }

  /** The field jobs as the records hold them (times in milliseconds), for the vendors' figures (server/vendor-directory.js). */
  fieldJobs() {
    return this.#all().jobs;
  }

  /** Revenue month by month from the services live in each month (and the credits paid), for a client or all. */
  revenue({ client = "", months = 12 } = {}) {
    const d = this.#all();
    const now = new Date(Date.now() + 3 * H);
    const out = [];
    for (let m = months - 1; m >= 0; m--) {
      const first = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - m, 1) - 3 * H;
      const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - m + 1, 1) - 3 * H;
      const mid = first + 14 * DAY;
      let mrc = 0;
      let nrc = 0;
      let services = 0;
      for (const s of d.services) {
        if (client && s.client !== client) continue;
        if (s.activatedOn && s.activatedOn <= mid && (!s.ceasedOn || s.ceasedOn > mid)) {
          mrc += s.mrc;
          services++;
        }
        if (s.activatedOn >= first && s.activatedOn < next) nrc += s.nrc;
      }
      const credits = d.tickets.filter((t) => (!client || t.client === client) && t.openedAt >= first && t.openedAt < next).reduce((sum, t) => sum + (t.creditQar ?? 0), 0);
      out.push({ month: new Date(first + 3 * H).toISOString().slice(0, 7), services, mrc, nrc, credits, net: mrc + nrc - credits });
    }
    return out;
  }

  quote(args) {
    return quote(args);
  }

  /** Feasibility for a new link between two places: the route on cables that are up, a diverse route, permits on it, the price and the lead time. */
  feasibility({ from, to, product = "P2P-2", connections = 1, client = "" } = {}) {
    const find = (x) => SITE[x] ?? NETWORK.sites.find((s) => lower(s.name).includes(lower(x)));
    const a = find(from);
    const b = find(to);
    if (!a || !b) return { error: `Unknown place: ${!a ? from : to}. Use a central office, POP or customer site.` };
    const down = new Set(this.#twin?.downSegments?.() ?? []);
    const primary = networkRoute(a.id, b.id, down);
    const diverse = primary ? networkRoute(a.id, b.id, new Set([...down, ...primary.segments])) : null;
    const distanceKm = km([a.lat, a.lon], [b.lat, b.lon]);
    const c = CLIENT[client];
    const q = quote({ product, distanceKm, connections, education: c?.education });
    const now = Date.now();
    const permits = this.#all().permits.filter((p) => primary?.segments.includes(p.segment) && p.endsAt > now);
    const capacity = primary ? Math.min(...primary.segments.map((id) => SEGMENT[id].fibres)) : 0;
    return {
      from: { id: a.id, name: a.name },
      to: { id: b.id, name: b.name },
      feasible: Boolean(primary),
      route: primary ? { segments: primary.segments, names: primary.segments.map((id) => SEGMENT[id].name), km: primary.km } : null,
      diverse: diverse ? { segments: diverse.segments, names: diverse.segments.map((id) => SEGMENT[id].name), km: diverse.km, shared: 0 } : null,
      radialKm: round(distanceKm, 1),
      smallestCableFibres: capacity,
      permits: permits.map((p) => ({ id: p.id, holder: p.holder, segment: p.segment, risk: p.risk })),
      readyForService: a.kind !== "venue" && b.kind !== "venue",
      leadTime: a.kind !== "venue" && b.kind !== "venue" ? `${SLA.supplyWorkingDays} working days (ready for service)` : "about 25-40 working days (survey, permits and civil works first)",
      quote: q,
    };
  }

  /** What a set of cables down takes out: services down or on their diverse route, by client, and the money at stake. */
  impactOf(downSegments) {
    const down = new Set(downSegments);
    const d = this.#all();
    const hit = d.services.filter((s) => s.status === "active" && s.path?.some((x) => down.has(x)));
    const isDown = (s) => !(s.protection?.length && !s.protection.some((x) => down.has(x)));
    const out = hit.filter(isDown);
    const clients = [...new Set(hit.map((s) => s.client))].map((id) => {
      const mine = hit.filter((s) => s.client === id);
      const dn = mine.filter(isDown);
      return { id, name: CLIENT[id]?.name, sector: CLIENT[id]?.sector, down: dn.length, rerouted: mine.length - dn.length, critical: dn.filter((s) => s.criticality === "critical").length, mrcQar: dn.reduce((sum, s) => sum + s.mrc, 0) };
    });
    const exposure = (hours) => out.reduce((sum, s) => sum + serviceCredit(s.mrc, Math.max(0, hours - SLA_PROFILES[s.sla].frtHours)).amount, 0);
    return {
      services: { down: out.length, rerouted: hit.length - out.length, critical: out.filter((s) => s.criticality === "critical").length },
      clients: clients.sort((a, b) => b.critical - a.critical || b.mrcQar - a.mrcQar),
      mrcAffectedQar: out.reduce((sum, s) => sum + s.mrc, 0),
      creditsIfRestoredIn: { "4h": exposure(4), "8h": exposure(8), "12h": exposure(12), "24h": exposure(30) },
      cellSites: out.filter((s) => s.product === "MBH").length,
      homes: out.filter((s) => s.product === "GPON").reduce((sum, s) => sum + (s.homes ?? 0), 0),
      serviceIds: out.map((s) => s.id),
    };
  }
  // ---------- live operations ----------

  #yy() {
    return dohaDay(Date.now()).slice(2, 4);
  }

  /** The network twin's faults become QNBN's incidents: a cut opens a major incident (one ticket per client), a power failure tickets for the clients colocated there. */
  attachTwin(twin) {
    this.#twin = twin;
    twin.on("incident", ({ type, incident }) => {
      try {
        if (type === "opened") this.#openFromTwin(incident);
        else if (type === "updated") {
          const mine = this.#live.incidents.find((i) => i.twinId === incident.id);
          if (mine && incident.missionId && mine.missionId !== incident.missionId) {
            mine.missionId = incident.missionId;
            this.#save().catch(() => {});
          }
        } else if (type === "resolved") this.#closeFromTwin(incident);
        else if (type === "reset") this.#closeAllLive("Twin reset: restored");
      } catch (error) {
        console.error("[qnbn] could not follow the twin:", error.message);
      }
    });
  }

  #openFromTwin(inc) {
    if (!["cut", "power"].includes(inc.kind) || this.#live.incidents.some((i) => i.twinId === inc.id)) return;
    const d = this.#all();
    const now = Date.now();
    const downSet = new Set(this.#twin?.downSegments?.() ?? []);
    const hit = inc.kind === "cut" ? d.services.filter((s) => s.status === "active" && s.path?.includes(inc.target)) : d.services.filter((s) => s.status === "active" && (s.aEnd === inc.target || s.bEnd === inc.target) && ["COLO", "XC", "CO-CO"].includes(s.product));
    const isDown = (s) => inc.kind === "power" || !(s.protection?.length && !s.protection.some((x) => downSet.has(x)));
    const down = hit.filter(isDown);
    const id = `MI-${this.#yy()}-${++this.#live.seq.incident}`;
    const tickets = [];
    for (const clientId of [...new Set(down.map((s) => s.client))]) {
      const mine = down.filter((s) => s.client === clientId).sort((x, y) => (y.criticality === "critical") - (x.criticality === "critical") || y.mrc - x.mrc);
      const lead = mine[0];
      const t = {
        id: `TT-${this.#yy()}-${++this.#live.seq.ticket}`,
        live: true,
        client: clientId,
        service: lead.id,
        services: mine.map((s) => s.id),
        serviceCount: mine.length,
        product: lead.product,
        priority: inc.kind === "power" ? "P2" : lead.criticality === "standard" ? "P2" : "P1",
        cause: inc.kind === "power" ? "power" : "excavation",
        causeLabel: inc.kind === "power" ? CAUSES.power : "Fibre cut (cause being confirmed on site)",
        detectedBy: inc.kind === "power" ? "NOC alarm" : "RFTS (automatic)",
        title: `Major incident ${id}: ${inc.title}`,
        description: clip(inc.alarm, 600),
        segment: inc.kind === "cut" ? inc.target : null,
        otdrKm: inc.km ?? null,
        region: lead.region,
        openedAt: now,
        frtDueAt: frtDue(now, lead.sla),
        slaProfile: lead.sla,
        frtTargetHours: SLA_PROFILES[lead.sla].frtHours,
        outage: inc.kind === "cut",
        excused: false,
        status: "open",
        owner: "operations",
        incident: id,
        mrcAffected: mine.reduce((sum, s) => sum + s.mrc, 0),
        creditQar: 0,
      };
      tickets.push(t);
    }
    const homes = down.filter((s) => s.product === "GPON").reduce((sum, s) => sum + (s.homes ?? 0), 0);
    const incident = { id, live: true, twinId: inc.id, kind: inc.kind, title: inc.title, segment: inc.kind === "cut" ? inc.target : null, site: inc.kind === "power" ? inc.target : null, permit: inc.permit ?? null, cause: inc.kind === "power" ? "power" : "excavation", causeLabel: tickets[0]?.causeLabel ?? CAUSES.excavation, lat: inc.lat, lon: inc.lon, openedAt: now, restoredAt: null, durationH: null, servicesDown: down.length, servicesRerouted: hit.length - down.length, clients: tickets.length, clientIds: [...new Set(hit.map((s) => s.client))], tickets: tickets.map((t) => t.id), homesAffected: homes, cellsAffected: down.filter((s) => s.product === "MBH").length, creditsQar: 0, region: regionOf(SITE[SEGMENT[inc.target]?.from] ?? SITE[inc.target]), status: "open", missionId: inc.missionId ?? null };
    this.#live.incidents.push(incident);
    this.#live.tickets.push(...tickets);
    this.#trim();
    this.#save().catch(() => {});
    this.emit("incident", { type: "opened", incident: publicRecord(incident) });
    for (const t of tickets) this.emit("ticket", { type: "opened", ticket: publicRecord(t), incident: id });
    this.emit("change");
  }

  #closeFromTwin(inc) {
    const incident = this.#live.incidents.find((i) => i.twinId === inc.id && i.status === "open");
    if (!incident) return;
    this.#closeIncident(incident, "Fibre spliced and verified with a bidirectional OTDR test; services restored on their primary route.");
  }

  #closeIncident(incident, resolution) {
    const now = Date.now();
    let credits = 0;
    for (const id of incident.tickets) {
      const t = this.#live.tickets.find((x) => x.id === id);
      if (!t || t.status !== "open") continue;
      Object.assign(t, this.#resolution(t, now, resolution));
      credits += t.creditQar;
      this.emit("ticket", { type: "resolved", ticket: publicRecord(t), incident: incident.id });
    }
    Object.assign(incident, { status: "resolved", restoredAt: now, durationH: round((now - incident.openedAt) / H, 2), creditsQar: credits });
    this.#save().catch(() => {});
    this.emit("incident", { type: "resolved", incident: publicRecord(incident) });
    this.emit("change");
  }

  #closeAllLive(resolution) {
    for (const incident of this.#live.incidents.filter((i) => i.status === "open")) this.#closeIncident(incident, resolution);
  }

  #trim() {
    if (this.#live.tickets.length > MAX_LIVE) this.#live.tickets.splice(0, this.#live.tickets.length - MAX_LIVE);
    if (this.#live.incidents.length > 60) this.#live.incidents.splice(0, this.#live.incidents.length - 60);
    if (this.#live.orders.length > 120) this.#live.orders.splice(0, this.#live.orders.length - 120);
  }

  /** An agent or a person opens a trouble ticket on a service. */
  async openTicket({ service, priority = "P3", title, description = "", cause = "splice", detectedBy = "Client (TT web portal)", by = null }) {
    const d = this.#all();
    const s = d.service[service];
    if (!s) throw Object.assign(new Error(`Unknown service ${service}`), { status: 404 });
    const now = Date.now();
    const t = { id: `TT-${this.#yy()}-${++this.#live.seq.ticket}`, live: true, client: s.client, service: s.id, product: s.product, priority: PRIORITY_RANK[priority] ? priority : "P3", cause: CAUSES[cause] ? cause : "splice", causeLabel: CAUSES[cause] ?? CAUSES.splice, detectedBy, title: clip(title || `${CLIENT[s.client].short}: fault reported on ${s.id}`, 200), description: clip(description, 800), segment: s.path?.[0] ?? null, region: s.region, openedAt: now, frtDueAt: frtDue(now, s.sla), slaProfile: s.sla, frtTargetHours: SLA_PROFILES[s.sla].frtHours, outage: priority === "P1" || priority === "P2", excused: false, status: "open", owner: priority === "P1" || priority === "P2" ? "operations" : "concierge", openedBy: by, creditQar: 0 };
    this.#live.tickets.push(t);
    this.#trim();
    await this.#save();
    this.emit("ticket", { type: "opened", ticket: publicRecord(t) });
    this.emit("change");
    return publicRecord(t);
  }

  async resolveTicket(id, { resolution = null, by = null } = {}) {
    const d = this.#all();
    const t = d.ticket[id];
    if (!t) throw Object.assign(new Error(`Unknown ticket ${id}`), { status: 404 });
    if (t.status !== "open") return publicRecord(t);
    const fields = { ...this.#resolution(t, Date.now(), resolution), resolvedBy: by };
    const live = this.#live.tickets.find((x) => x.id === id);
    if (live) Object.assign(live, fields);
    else this.#live.overrides.tickets[id] = fields;
    await this.#save();
    const out = this.ticket(id);
    this.emit("ticket", { type: "resolved", ticket: out });
    this.emit("change");
    return out;
  }

  /**
   * A new order from a client: feasibility on the live network, the tariff quote and the supply date. A connection designed
   * in Network planning (server/noc/connection.js) brings its own radial distance (the price band), whether the building
   * is ready for service and the project lead time, and its design ID. An order placed elsewhere keeps what it was given
   * there: its number (`id`, in QNBN's form SO-yy-nnnn, the number the platform writes it to Dynamics 365 under; 409 when
   * the platform already has it), its reference (`externalId`) and when the client placed it (`orderedAt`: the supply
   * time and the committed date run from then). Without a number it gets the platform's next one that is free.
   */
  async createOrder({ id = null, externalId = null, orderedAt = null, client, product = "P2P-2", from, to, connections = 1, title = "", by = null, channel = "AI Orchestrator", design = null, distanceKm = null, rfsBuilding = null, targetDays = null }) {
    const number = id === null || id === undefined || id === "" ? null : String(id).trim().toUpperCase();
    if (number !== null && !ORDER_NUMBER.test(number)) throw Object.assign(new Error(`Order number “${clip(id, 30)}” is not in QNBN's form (SO-yy-nnnn)`), { status: 400 });
    const c = CLIENT[client] ?? CLIENTS.find((x) => lower(x.name).includes(lower(client)) || lower(x.short) === lower(client));
    if (!c) throw Object.assign(new Error(`Unknown client ${client}`), { status: 404 });
    if (typeof product !== "string" || !Object.hasOwn(PRODUCTS, product)) throw Object.assign(new Error(`Unknown product ${product}`), { status: 400 });
    const f = this.feasibility({ from, to, product, connections, client: c.id });
    if (f.error) throw Object.assign(new Error(f.error), { status: 400 });
    if (Number.isFinite(distanceKm) && distanceKm > 0) {
      f.radialKm = round(distanceKm, 1);
      f.quote = quote({ product, distanceKm, connections, education: c.education });
    }
    const now = Date.now();
    const rfs = typeof rfsBuilding === "boolean" ? rfsBuilding : f.readyForService;
    const target = rfs ? SLA.supplyWorkingDays : Number.isFinite(targetDays) && targetDays > 0 ? Math.round(targetDays) : 30;
    const placed = placedAt(orderedAt, now);
    const committedAt = addWorkingDays(placed, target);
    const d = this.#all();
    if (number && d.order[number]) throw Object.assign(new Error(`Order ${number} is already one of QNBN's orders`), { status: 409 });
    // Services are numbered on from where the order numbers left them, orders on the platform's own numbers: each skips a
    // number already in use (an order that came with its own number).
    this.#live.seq.service ??= 20000 + this.#live.seq.order;
    let serviceId;
    do {
      serviceId = `QN-${SERVICE_CODE[product]}-${this.#live.seq.service++}`;
    } while (d.service[serviceId]);
    let orderId = number;
    while (!orderId || d.order[orderId]) orderId = `SO-${this.#yy()}-${++this.#live.seq.order}`;
    const newService = { id: serviceId, client: c.id, product, name: `${c.short} · ${f.from.name} ↔ ${f.to.name}`, aEnd: f.from.id, bEnd: f.to.id, distanceKm: f.radialKm, routeKm: f.route?.km ?? 0, path: f.route?.segments ?? [], protection: null, fibres: (PRODUCTS[product].fibres ?? 2) * connections, connections, mrc: f.quote.mrc, nrc: f.quote.nrc, status: "pending", activatedOn: null, criticality: c.sla === "Critical" ? "critical" : c.sla === "Enhanced" ? "high" : "standard", sla: c.sla, region: regionOf(SITE[f.to.id]) };
    const o = { id: orderId, live: true, client: c.id, service: serviceId, product, title: clip(title || `${c.short}: ${PRODUCTS[product].name}, ${f.from.name} ↔ ${f.to.name}`, 200), aEnd: f.from.id, bEnd: f.to.id, distanceKm: f.radialKm, connections, mrc: f.quote.mrc, nrc: f.quote.nrc, quoteQar: f.quote.firstYear, region: newService.region, owner: "frontoffice", channel, externalId: clip(externalId, 60) || null, status: "open", stage: "Quoted", orderedAt: placed, committedAt, rfsAt: null, rfsBuilding: rfs, targetDays: target, design: design ? String(design).slice(0, 20) : null, supplyDays: null, delayDays: 0, compensationDays: 0, onTime: true, atRisk: f.permits.length > 0, stages: [{ stage: "Received", at: placed }, { stage: "Feasibility", at: now }, { stage: "Quoted", at: now }], createdBy: by, feasibility: { route: f.route, diverse: f.diverse, permits: f.permits }, newService };
    this.#live.orders.push(o);
    this.#trim();
    await this.#save();
    const out = this.order(o.id);
    this.emit("order", { type: "opened", order: out });
    this.emit("change");
    return out;
  }

  /** Moves an order to a stage (or on to the next one); at Handover the service goes live. */
  async advanceOrder(id, { stage = null, by = null } = {}) {
    const d = this.#all();
    const o = d.order[id];
    if (!o) throw Object.assign(new Error(`Unknown order ${id}`), { status: 404 });
    if (o.status !== "open") return this.order(id);
    const flow = ORDER_STAGES.filter((s) => !o.rfsBuilding || !["Permits", "Civil works"].includes(s));
    const next = stage && flow.includes(stage) ? stage : flow[Math.min(flow.length - 1, flow.indexOf(o.stage) + 1)];
    const now = Date.now();
    const fields = { stage: next, stages: [...(o.stages ?? []), { stage: next, at: now }], movedBy: by };
    if (next === "Handover") {
      const supplyDays = workingDaysBetween(o.orderedAt, now);
      const delayDays = Math.max(0, now > o.committedAt ? workingDaysBetween(o.committedAt, now) : 0);
      Object.assign(fields, { status: "completed", rfsAt: now, supplyDays, delayDays, compensationDays: supplyCompensationDays(delayDays), onTime: delayDays === 0 });
      if (o.service) this.#live.overrides.services[o.service] = { status: "active", activatedOn: now };
    }
    const live = this.#live.orders.find((x) => x.id === id);
    if (live) Object.assign(live, fields);
    else this.#live.overrides.orders[id] = { ...(this.#live.overrides.orders[id] ?? {}), ...fields };
    await this.#save();
    const out = this.order(id);
    this.emit("order", { type: next === "Handover" ? "completed" : "advanced", order: out });
    this.emit("change");
    return out;
  }

  // ---------- client service: live actions ----------

  #note(record, action, by, note) {
    return [...(record.log ?? []), { at: Date.now(), action, by: by ?? null, note: note ? clip(note, 500) : null }];
  }

  #put(kind, id, fields) {
    const live = (this.#live[kind] ?? []).find((x) => x.id === id);
    if (live) Object.assign(live, fields);
    else this.#live.overrides[kind][id] = { ...(this.#live.overrides[kind][id] ?? {}), ...fields };
  }

  /** A client's representative complains (by phone, email, the website form, the account manager or the CRA). */
  async openComplaint({ client, contact = null, channel = COMPLAINT_CHANNELS[1], category = "account", severity = "Medium", subject, description = "", relatedType = null, related = null, service = null, by = null }) {
    const c = clientOf(client);
    if (!c) throw fail(404, `Unknown client ${client}. QNBN's clients are organisations (operators, government entities, enterprises).`);
    if (!COMPLAINT_CATEGORIES[category]) throw fail(400, `Unknown category ${category}. Use one of: ${Object.keys(COMPLAINT_CATEGORIES).join(", ")}.`);
    if (!subject) throw fail(400, "A complaint needs a subject.");
    const d = this.#all();
    const people = d.contacts.filter((p) => p.client === c.id).map((p) => ({ ...p, ...personOf(p) }));
    const person = contact ? people.find((p) => lower(p.name) === lower(contact) || p.key === contact || lower(p.name).includes(lower(contact))) : people.find((p) => p.primary);
    const now = Date.now();
    const rec = {
      id: `CMP-${this.#yy()}-${String(++this.#live.seq.complaint).padStart(4, "0")}`,
      live: true,
      client: c.id,
      contact: person?.name ?? (contact ? clip(contact, 80) : null),
      contactKey: person?.key ?? null,
      contactRole: person?.role ?? null,
      channel: clip(channel || COMPLAINT_CHANNELS[1], 80),
      category,
      categoryLabel: COMPLAINT_CATEGORIES[category].label,
      severity: SEVERITIES.includes(severity) ? severity : "Medium",
      subject: clip(subject, 200),
      description: clip(description, 1500),
      relatedType,
      related,
      service: service && d.service[service] ? service : null,
      owner: COMPLAINT_CATEGORIES[category].owner,
      openedAt: now,
      ackDueAt: addWorkingHours(now, COMPLAINT_RULES.ackWorkingHours),
      acknowledgedAt: now,
      investigatingAt: null,
      awaitingClientAt: null,
      resolveDueAt: addWorkingDays(now, COMPLAINT_RULES.resolveWorkingDays),
      resolvedAt: null,
      closedAt: null,
      escalations: channel === COMPLAINT_CHANNELS[5] ? [{ level: 3, at: now, to: ESCALATION[3] }] : [],
      rootCause: null,
      resolution: null,
      compensation: null,
      compensationQar: 0,
      satisfaction: null,
      createdBy: by,
      log: [{ at: now, action: "registered", by, note: `Registered and acknowledged; owner ${agentLabel(COMPLAINT_CATEGORIES[category].owner)}` }],
    };
    this.#live.complaints.push(rec);
    if (this.#live.complaints.length > MAX_LIVE) this.#live.complaints.splice(0, this.#live.complaints.length - MAX_LIVE);
    await this.#save();
    this.#remember("complaint", rec.id);
    const out = this.complaint(rec.id);
    this.emit("complaint", { type: "opened", complaint: out });
    this.emit("change");
    return out;
  }

  /** Moves a complaint on: acknowledge, investigate, await the client, resolve (root cause, resolution, compensation), close, escalate or reopen. */
  async updateComplaint(id, { action, note = null, rootCause = null, resolution = null, compensation = null, compensationQar = null, satisfaction = null, by = null } = {}) {
    const d = this.#all();
    const c = d.complaint[id];
    const now = Date.now();
    if (!c || c.openedAt > now) throw fail(404, `Unknown complaint ${id}`);
    const status = complaintStatus(c, now);
    const acked = c.acknowledgedAt && c.acknowledgedAt <= now ? {} : { acknowledgedAt: now };
    const fields = {};
    if (action === "acknowledge") Object.assign(fields, acked);
    else if (action === "investigate") Object.assign(fields, acked, { investigatingAt: now, awaitingClientAt: null });
    else if (action === "await") Object.assign(fields, acked, { awaitingClientAt: now });
    else if (action === "resolve") {
      if (["Resolved", "Closed"].includes(status)) return this.complaint(id);
      Object.assign(fields, acked, { resolvedAt: now, closedAt: null, rootCause: rootCause ?? c.rootCause ?? null, resolution: clip(resolution ?? note ?? c.resolution ?? "Resolved with the client.", 600), compensation: compensation ?? c.compensation ?? null, compensationQar: Number(compensationQar ?? c.compensationQar ?? 0) || 0 });
      fields.escalations = (c.escalations ?? []).filter((e) => e.at <= now);
    } else if (action === "close") Object.assign(fields, acked, { closedAt: now, resolvedAt: c.resolvedAt && c.resolvedAt <= now ? c.resolvedAt : now, satisfaction: satisfaction ? Math.max(1, Math.min(5, Number(satisfaction))) : (c.satisfaction ?? null) });
    else if (action === "escalate") {
      const level = Math.min(3, escalationOf(c, now) + 1);
      Object.assign(fields, acked, { escalations: [...(c.escalations ?? []).filter((e) => e.at <= now), { level, at: now, to: ESCALATION[level], by }] });
    } else if (action === "reopen") Object.assign(fields, { resolvedAt: null, closedAt: null, awaitingClientAt: null, investigatingAt: now, reopenedAt: now });
    else throw fail(400, "Use action acknowledge, investigate, await, resolve, close, escalate or reopen.");
    fields.log = this.#note(c, action, by, note);
    this.#put("complaints", id, fields);
    await this.#save();
    this.#remember("complaint", id);
    const out = this.complaint(id);
    this.emit("complaint", { type: { acknowledge: "acknowledged", investigate: "investigating", await: "awaiting-client", resolve: "resolved", close: "closed", escalate: "escalated", reopen: "reopened" }[action], complaint: out });
    this.emit("change");
    return out;
  }

  /** A Billing Dispute Notice (MSFA 7.1): within 30 days of the invoice date, with the reason and the amount; the rest stays payable. */
  async raiseDispute({ invoice, reason = "rate", amount, contact = null, note = null, by = null }) {
    const d = this.#all();
    const inv = d.invoice[invoice];
    const now = Date.now();
    if (!inv || inv.issuedAt > now) throw fail(404, `Unknown invoice ${invoice}`);
    const window = inv.issuedAt + BILLING.disputeDays * DAY;
    if (now > window) throw fail(422, `${inv.id} was issued on ${dohaDay(inv.issuedAt)}. The framework agreement (clause 7.1) only accepts a Billing Dispute Notice within ${BILLING.disputeDays} days of the invoice date (by ${dohaDay(window)}). Raise a complaint or a credit request instead.`);
    const open = inv.dispute && d.dispute[inv.dispute] && disputeOpen(d.dispute[inv.dispute], now);
    if (open) throw fail(409, `${inv.id} is already in dispute (${inv.dispute}).`);
    const value = round(Number(amount), 2);
    if (!(value > 0) || value > inv.total) throw fail(400, `The disputed amount must be above zero and at most the invoice total (QAR ${round(inv.total, 2)}).`);
    const id = `BD-${this.#yy()}-${String(++this.#live.seq.dispute).padStart(3, "0")}`;
    const rec = { id, live: true, invoice: inv.id, client: inv.client, contact, contactKey: null, reason: DISPUTE_REASONS[reason] ? reason : "rate", reasonLabel: DISPUTE_REASONS[reason] ?? clip(reason, 120), amount: value, invoiceTotal: inv.total, invoiceIssuedAt: inv.issuedAt, noticeAt: now, negotiationDueAt: now + BILLING.negotiationDays * DAY, investigatingAt: null, jointAt: null, escalatedAt: null, craAt: null, resolvedAt: null, outcome: null, creditAmount: 0, creditNote: null, owner: "finance", channel: "Billing Dispute Notice by email to the QNBN representative", note: note ? clip(note, 600) : null, createdBy: by, log: [{ at: now, action: "notified", by, note }] };
    this.#live.disputes.push(rec);
    // The disputed amount is withheld from the payments still to come.
    let withheld = value;
    const payments = [...(inv.payments ?? [])].map((p) => ({ ...p }));
    for (const p of payments.filter((x) => x.at > now).reverse()) {
      const cut = Math.min(p.amount, withheld);
      p.amount = round(p.amount - cut, 2);
      withheld = round(withheld - cut, 2);
    }
    this.#put("invoices", inv.id, { dispute: id, disputeAmount: value, disputeNoticeAt: now, disputeResolvedAt: null, payments: payments.filter((p) => p.amount > 0) });
    await this.#save();
    this.#remember("dispute", id);
    this.#remember("invoice", inv.id);
    const out = this.dispute(id);
    this.emit("dispute", { type: "notified", dispute: out });
    this.emit("change");
    return out;
  }

  /**
   * Moves a billing dispute on: investigate, joint investigation, escalate to senior management, refer to the CRA, or
   * resolve. Resolving it is a credit decision: `identity` (the person, from the console) must be one of the approvers for
   * credits and credit notes whenever Access management names any.
   */
  async updateDispute(id, { action, outcome = "Credit note issued", creditAmount = null, note = null, by = null, identity = null } = {}) {
    const d = this.#all();
    const x = d.dispute[id];
    const now = Date.now();
    if (!x || x.noticeAt > now) throw fail(404, `Unknown dispute ${id}`);
    if (x.resolvedAt && x.resolvedAt <= now) return this.dispute(id);
    if (action === "resolve") designatedOnly(identity, "credits", "Settle a billing dispute");
    const fields = { log: this.#note(x, action, by, note) };
    if (action === "investigate") fields.investigatingAt = now;
    else if (action === "joint") fields.jointAt = now;
    else if (action === "escalate") fields.escalatedAt = now;
    else if (action === "refer") fields.craAt = now;
    else if (action === "resolve") {
      if (!["Credit note issued", "Partly upheld", "Charges confirmed"].includes(outcome)) throw fail(400, "The outcome is Credit note issued, Partly upheld or Charges confirmed.");
      const credit = outcome === "Charges confirmed" ? 0 : round(Number(creditAmount ?? (outcome === "Partly upheld" ? x.amount / 2 : x.amount)), 2);
      if (!(credit >= 0) || credit > x.amount + 0.005) throw fail(400, `The credit must be between QAR 0 and the disputed QAR ${round(x.amount, 2)}.`);
      // One credit note per dispute: its number comes from the dispute's own ID.
      Object.assign(fields, { resolvedAt: now, outcome, creditAmount: credit, creditNote: credit ? `CN-${dohaDay(now).slice(2, 4)}${dohaDay(now).slice(5, 7)}-D${x.id.slice(3).replace("-", "")}` : null });
      const inv = d.invoice[x.invoice];
      if (inv) this.#put("invoices", inv.id, settledInvoice(inv, x, { credit, creditNote: fields.creditNote, now, payAt: addWorkingDays(now, 5) }));
    } else throw fail(400, "Use action investigate, joint, escalate, refer or resolve.");
    if (action !== "resolve" && !x.investigatingAt) fields.investigatingAt = now;
    this.#put("disputes", id, fields);
    await this.#save();
    this.#remember("dispute", id);
    this.#remember("invoice", x.invoice);
    const out = this.dispute(id);
    this.emit("dispute", { type: { investigate: "investigating", joint: "joint-investigation", escalate: "escalated", refer: "referred-to-cra", resolve: "resolved" }[action], dispute: out });
    this.emit("change");
    return out;
  }

  /**
   * A colocated client asks to reach its equipment in a central office (2 working days ahead unless it is an emergency).
   * `requester` ({ id, upn }): the colleague who asked for the client, who may not approve it too.
   */
  async requestAccess({ client, site, purpose = "Install new equipment in our rack", visitors = 1, start = null, hours = 3, emergency = false, contact = null, by = null, requester = null }) {
    const c = clientOf(client);
    if (!c) throw fail(404, `Unknown client ${client}`);
    const d = this.#all();
    const target = SITE[site] ?? NETWORK.sites.find((s) => lower(s.name).includes(lower(site)));
    if (!target) throw fail(404, `Unknown central office ${site}`);
    const present = d.services.some((s) => s.client === c.id && s.status !== "ceased" && ["COLO", "XC", "CO-CO"].includes(s.product) && (s.aEnd === target.id || s.bEnd === target.id));
    if (!present) throw fail(422, `${c.name} has no rack, cross-connect or CO-CO link at ${target.name}; central office access is for clients with equipment there.`);
    const now = Date.now();
    const today = dohaMidnight(dohaDay(now));
    const wanted = start ? Date.parse(start) : null;
    const slotStartAt = Number.isFinite(wanted) ? wanted : emergency ? now + H : addWorkingDays(today, ACCESS_RULES.leadWorkingDays) + 9 * H;
    if (slotStartAt < now) throw fail(400, "The visit must be in the future.");
    const leadDays = workingDaysBetween(today, dohaMidnight(dohaDay(slotStartAt)));
    const rec = { id: `AR-${this.#yy()}-${String(++this.#live.seq.access).padStart(4, "0")}`, live: true, client: c.id, contact, contactKey: null, site: target.id, siteName: target.name, purpose: clip(purpose, 160), visitors: Math.max(1, Math.min(8, Number(visitors) || 1)), emergency: Boolean(emergency), requestedAt: now, slotStartAt, slotEndAt: slotStartAt + Math.max(1, Math.min(12, Number(hours) || 3)) * H, leadTimeShort: !emergency && leadDays < ACCESS_RULES.leadWorkingDays, decision: null, decidedAt: null, decidedBy: null, rejectReason: null, escort: "QNBN escort and permit to work", outcome: null, cancelledAt: null, escortLateMin: 0, owner: "operations", createdBy: by, ...(requester?.id || requester?.upn ? { requester: { id: requester.id ?? null, upn: requester.upn ?? null } } : {}), log: [{ at: now, action: "requested", by, note: null }] };
    this.#live.access.push(rec);
    await this.#save();
    this.#remember("access", rec.id);
    const out = this.accessRequest(rec.id);
    this.emit("access", { type: "requested", access: out });
    this.emit("change");
    return out;
  }

  /**
   * Approves or rejects a central office visit. `identity` (the person, from the console) must be one of the approvers for
   * central office access whenever Access management names any, and never the colleague who asked for it.
   */
  async decideAccess(id, { decision = "Approved", reason = null, by = null, identity = null } = {}) {
    const d = this.#all();
    const a = d.accessById[id];
    const now = Date.now();
    if (!a || a.requestedAt > now) throw fail(404, `Unknown access request ${id}`);
    if (a.decidedAt && a.decidedAt <= now) return this.accessRequest(id);
    designatedOnly(identity, "access-requests", "Approve or reject central office access", a.requester ?? null);
    const ok = decision !== "Rejected";
    this.#put("access", id, { decision: ok ? "Approved" : "Rejected", decidedAt: now, decidedBy: by ?? "QNBN", rejectReason: ok ? null : clip(reason ?? "Does not meet the central office access procedure", 200), outcome: ok ? (a.outcome ?? "Completed") : null, log: this.#note(a, ok ? "approved" : "rejected", by, reason) });
    await this.#save();
    this.#remember("access", id);
    const out = this.accessRequest(id);
    this.emit("access", { type: ok ? "approved" : "rejected", access: out });
    this.emit("change");
    return out;
  }

  /** Moves planned works to a later window and notifies the clients again: `days` later, or (without days) to the first window that gives the full notice. */
  async rescheduleWork(id, { days = null, reason = null, by = null } = {}) {
    const d = this.#all();
    const w = d.work[id];
    const now = Date.now();
    if (!w) throw fail(404, `Unknown planned works ${id}`);
    if (w.windowStartAt <= now) throw fail(422, `${id} has already started or finished.`);
    const noticeFor = (start) => workingDaysBetween(dohaMidnight(dohaDay(now)), dohaMidnight(dohaDay(start)));
    let shiftDays = Number(days) > 0 ? Math.min(60, Math.round(Number(days))) : null;
    for (let d = 1; !shiftDays && d <= 60; d++) if (noticeFor(w.windowStartAt + d * DAY) >= MAINTENANCE_RULES.noticeWorkingDays) shiftDays = d;
    const shift = (shiftDays ?? 14) * DAY;
    const windowStartAt = w.windowStartAt + shift;
    const notice = workingDaysBetween(dohaMidnight(dohaDay(now)), dohaMidnight(dohaDay(windowStartAt)));
    this.#put("works", id, { windowStartAt, windowEndAt: w.windowEndAt + shift, notifiedAt: now, noticeWorkingDays: notice, shortNotice: notice < MAINTENANCE_RULES.noticeWorkingDays, rescheduledAt: now, log: this.#note(w, "rescheduled", by, reason) });
    await this.#save();
    this.#remember("work", id);
    const out = this.work(id);
    this.emit("work", { type: "rescheduled", work: out });
    this.emit("change");
    return out;
  }

  /** Billing runs after the generated history: on each issue date the month's invoices are raised from the live services. */
  #billingCatchUp(now) {
    const g = this.#generated();
    const last = g.invoices.at(-1)?.period;
    if (!last) return false;
    let [y, m] = last.split("-").map(Number);
    const made = new Set(this.#live.invoices.map((i) => i.period));
    let changed = false;
    for (let k = 0; k < 6; k++) {
      m = m === 12 ? 1 : m + 1;
      if (m === 1) y++;
      const run = billingRun(y, m);
      if (run.issuedAt > now) break;
      if (made.has(run.key)) continue;
      const list = this.#invoiceRun(run);
      this.#live.invoices.push(...list);
      this.#cache = null;
      this.#remember("invoice", ...list.map((i) => i.id));
      changed = true;
      this.emit("invoice", { type: "run", period: run.key, invoices: list.length, billedQar: round(list.reduce((s, i) => s + i.total, 0)) });
    }
    if (this.#live.invoices.length > 400) this.#live.invoices.splice(0, this.#live.invoices.length - 400);
    return changed;
  }

  #invoiceRun(run) {
    const d = this.#all();
    const rows = new Map();
    const add = (client, row) => (rows.get(client) ?? rows.set(client, []).get(client)).push(row);
    for (const s of d.services) if (s.activatedOn && s.activatedOn <= run.periodEndAt && (!s.ceasedOn || s.ceasedOn > run.periodStartAt)) add(s.client, { product: s.product, services: 1, mrc: s.mrc, nrc: s.activatedOn >= run.periodStartAt ? s.nrc : 0, credits: 0 });
    for (const t of d.tickets) if (t.creditQar && t.restoredAt >= run.periodStartAt && t.restoredAt <= run.periodEndAt) add(t.client, { product: t.product, services: 0, mrc: 0, nrc: 0, credits: t.creditQar });
    const out = [];
    let seq = 0;
    for (const c of CLIENTS) {
      const lines = invoiceLines(rows.get(c.id) ?? []);
      const total = round(lines.reduce((s, l) => s + l.amount, 0), 2);
      if (total <= 0) continue;
      const inv = { id: `INV-${run.code}-${String(++seq).padStart(4, "0")}`, live: true, client: c.id, period: run.key, periodStartAt: run.periodStartAt, periodEndAt: run.periodEndAt, issuedAt: run.issuedAt, dueAt: run.dueAt, currency: "QAR", addressedTo: `${c.name} · Accounts payable`, lines, total, payments: [], dispute: null };
      inv.payments = plannedPayments(inv, c, rng(`inv:${run.key}:${c.id}`)).map((p, i) => ({ ...p, id: `PAY-${run.code}-L${String(seq).padStart(3, "0")}${i}` }));
      out.push(inv);
    }
    return out;
  }

  /** Statuses move with time (acknowledged, paid, works started, visits done): each change becomes an event for Fabric and Dynamics 365. */
  #transitions(now) {
    const d = this.#all();
    const snap = new Map();
    for (const [kind, list, tracked] of TRACKED) for (const r of d[list]) if (tracked(r, now)) snap.set(`${kind}|${r.id}`, trackedStatus(kind, r, now));
    const before = this.#statusBase;
    this.#statusBase = snap;
    if (!before || this.#statusDay !== this.#day) {
      this.#statusDay = this.#day;
      return;
    }
    let moved = 0;
    const slug = (text) => lower(text).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    for (const [key, value] of snap) {
      const was = before.get(key);
      if (was === value) continue;
      const [kind, id] = key.split("|");
      moved++;
      try {
        if (was === undefined) this.#emitRecord(kind, id, FIRST_EVENT[kind], d, now);
        else if (kind === "complaint") {
          const [status, level] = value.split("|");
          const [wasStatus, wasLevel] = was.split("|");
          const view = complaintView(d.complaint[id], now);
          if (Number(level) > Number(wasLevel)) this.emit("complaint", { type: "escalated", complaint: view });
          if (status !== wasStatus) this.emit("complaint", { type: slug(status), complaint: view });
        } else this.#emitRecord(kind, id, kind === "dispute" ? (DISPUTE_EVENT[value] ?? slug(value)) : kind === "claim" ? claimEvent(value) : slug(value), d, now);
      } catch (error) {
        console.error("[qnbn] transition event failed:", error.message);
      }
    }
    if (moved) this.emit("change");
  }

  /** A record's event for Fabric and Dynamics 365, with the record as the views show it. */
  #emitRecord(kind, id, type, d, now) {
    if (kind === "complaint") this.emit("complaint", { type, complaint: complaintView(d.complaint[id], now) });
    else if (kind === "dispute") this.emit("dispute", { type, dispute: disputeView(d.dispute[id], now) });
    else if (kind === "invoice") this.emit("invoice", { type, invoice: invoiceView(d.invoice[id], now, false) });
    else if (kind === "work") this.emit("work", { type, work: workView(d.work[id], now) });
    else if (kind === "access") this.emit("access", { type, access: accessView(d.accessById[id], now) });
    else if (kind === "claim") this.emit("claim", { type, claim: claimView(d.claim[id], now) });
  }

  /** After a live action: the tick's baseline takes the records' new status, so the change it already announced is not sent again. */
  #remember(kind, ...ids) {
    if (!this.#statusBase) return;
    const [, list] = TRACKED.find(([k]) => k === kind);
    const d = this.#all();
    const now = Date.now();
    for (const id of ids) {
      const r = d[list].find((x) => x.id === id);
      if (r) this.#statusBase.set(`${kind}|${id}`, trackedStatus(kind, r, now));
    }
  }

  /** Back to the generated records (the demo reset). */
  async reset() {
    this.#live = Qnbn.#empty(this.#live.seq);
    this.#statusBase = null;
    await this.#save();
    this.emit("change");
  }

  // ---------- client service and commercial: complaints, billing, agreements, planned works, access, reviews, claims ----------

  complaints({ status = "", category = "", client = "", severity = "", channel = "", open = null, days = 0, q = "", limit = 100 } = {}) {
    const now = Date.now();
    const since = Number(days) ? now - Number(days) * DAY : 0;
    const cid = client ? clientOf(client)?.id ?? "?" : "";
    const words = lower(q);
    const list = this.#all()
      .complaints.filter((c) => c.openedAt <= now && c.openedAt >= since && (!cid || c.client === cid) && (!category || c.category === category))
      .map((c) => complaintView(c, now))
      .filter((c) => (!status || lower(c.status) === lower(status)) && (!severity || lower(c.severity) === lower(severity)) && (!channel || lower(c.channel).includes(lower(channel))) && (open === null || open === "" || c.open === (open === true || open === "true")) && (!words || lower(`${c.id} ${c.subject} ${c.description} ${c.clientName} ${c.categoryLabel}`).includes(words)));
    return { total: list.length, open: list.filter((c) => c.open).length, overdue: list.filter((c) => c.overdue).length, escalated: list.filter((c) => c.escalation > 0).length, byStatus: tally(list, "status"), byCategory: tally(list, "category"), bySeverity: tally(list, "severity"), byChannel: tally(list, "channel"), items: list.reverse().slice(0, Number(limit) || 100) };
  }

  /** How QNBN handles complaints over a window: volumes, the 1-day acknowledgement and 10-day resolution, escalations, CSAT. */
  complaintStats({ days = 90 } = {}) {
    const now = Date.now();
    const list = this.#all().complaints.filter((c) => c.openedAt <= now && c.openedAt >= now - Number(days || 90) * DAY);
    const acked = list.filter((c) => c.acknowledgedAt && c.acknowledgedAt <= now);
    const resolved = list.filter((c) => c.resolvedAt && c.resolvedAt <= now);
    const rated = list.filter((c) => complaintStatus(c, now) === "Closed" && c.satisfaction);
    const byClient = Object.entries(tally(list, "client")).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([id, count]) => ({ id, name: CLIENT[id]?.name, count }));
    return {
      days: Number(days || 90),
      total: list.length,
      last7Days: list.filter((c) => c.openedAt >= now - 7 * DAY).length,
      open: list.filter((c) => complaintOpen(c, now)).length,
      ackWithin1WorkingDay: acked.length ? round(acked.filter((c) => c.acknowledgedAt <= c.ackDueAt).length / acked.length, 3) : null,
      resolvedWithin10WorkingDays: resolved.length ? round(resolved.filter((c) => c.resolvedAt <= c.resolveDueAt).length / resolved.length, 3) : null,
      avgResolveDays: resolved.length ? round(resolved.reduce((s, c) => s + (c.resolvedAt - c.openedAt) / DAY, 0) / resolved.length, 1) : null,
      escalated: list.filter((c) => escalationOf(c, now) > 0).length,
      referredByCra: list.filter((c) => c.channel === COMPLAINT_CHANNELS[5]).length,
      csat: rated.length ? round(rated.reduce((s, c) => s + c.satisfaction, 0) / rated.length, 2) : null,
      byCategory: Object.entries(tally(list, "category")).map(([key, count]) => ({ key, label: COMPLAINT_CATEGORIES[key]?.label ?? key, count })).sort((a, b) => b.count - a.count),
      bySeverity: tally(list, "severity"),
      byChannel: tally(list, "channel"),
      byClient,
      rules: COMPLAINT_RULES,
    };
  }

  complaint(id) {
    const d = this.#all();
    const c = d.complaint[id];
    if (!c || c.openedAt > Date.now()) return null;
    const related = c.related ? this.entity(`${{ ticket: "ticket", order: "order", incident: "incident", invoice: "invoice", work: "work", access: "access", opportunity: "opportunity", job: "job" }[c.relatedType] ?? "x"}:${c.related}`) : null;
    const person = d.contacts.find((p) => p.id === c.contactKey);
    return { ...complaintView(c), relatedRecord: related ? { type: c.relatedType, id: c.related, title: related.title ?? related.subject ?? related.name ?? null, status: related.status ?? null } : null, contactEmail: person?.email ?? null, contactPhone: person?.phone ?? null, accountManager: accountManagerOf(CLIENT[c.client]).name };
  }

  /** Receivables: what is billed, paid, overdue (aged), disputed and due next, for one client or all. */
  billing({ client = "" } = {}) {
    const now = Date.now();
    const d = this.#all();
    const cid = client ? clientOf(client)?.id ?? "?" : "";
    const invs = d.invoices.filter((i) => i.issuedAt <= now && (!cid || i.client === cid));
    const states = invs.map((inv) => ({ inv, st: invoiceState(inv, now) }));
    const open = states.filter((x) => x.st.balance > 0.5);
    const aging = { current: 0, "1-30": 0, "31-60": 0, "61-90": 0, "90+": 0 };
    for (const { st } of open) aging[st.daysOverdue <= 0 ? "current" : st.daysOverdue <= 30 ? "1-30" : st.daysOverdue <= 60 ? "31-60" : st.daysOverdue <= 90 ? "61-90" : "90+"] += st.balance;
    const lastPeriod = invs.reduce((m, i) => (i.period > m ? i.period : m), "");
    const billed90 = invs.filter((i) => i.issuedAt >= now - 90 * DAY).reduce((s, i) => s + i.total, 0);
    const outstanding = open.reduce((s, x) => s + x.st.balance, 0);
    const overdue = open.filter((x) => x.st.daysOverdue > 0);
    const owed = new Map();
    for (const { inv, st } of overdue) owed.set(inv.client, { qar: (owed.get(inv.client)?.qar ?? 0) + st.balance, invoices: (owed.get(inv.client)?.invoices ?? 0) + 1, oldest: Math.max(owed.get(inv.client)?.oldest ?? 0, st.daysOverdue) });
    const disputes = d.disputes.filter((x) => (!cid || x.client === cid) && disputeOpen(x, now));
    const thisMonth = new Date(now + 3 * H);
    let next = billingRun(thisMonth.getUTCFullYear(), thisMonth.getUTCMonth() + 1);
    if (next.issuedAt <= now) next = billingRun(thisMonth.getUTCMonth() === 11 ? thisMonth.getUTCFullYear() + 1 : thisMonth.getUTCFullYear(), ((thisMonth.getUTCMonth() + 1) % 12) + 1);
    const year = `${dohaDay(now).slice(0, 4)}-01-01`;
    return {
      at: iso(now),
      client: cid || null,
      outstandingQar: round(outstanding),
      overdueQar: round(overdue.reduce((s, x) => s + x.st.balance, 0)),
      overdueInvoices: overdue.length,
      aging: Object.fromEntries(Object.entries(aging).map(([k, v]) => [k, round(v)])),
      dsoDays: billed90 ? round((outstanding / billed90) * 90, 1) : null,
      lastRun: { period: lastPeriod, invoices: invs.filter((i) => i.period === lastPeriod).length, billedQar: round(invs.filter((i) => i.period === lastPeriod).reduce((s, i) => s + i.total, 0)) },
      nextRun: { period: next.key, cutoffAt: iso(next.periodEndAt), issueAt: iso(next.issuedAt), dueAt: iso(next.dueAt) },
      collected30Qar: round(invs.flatMap((i) => i.payments ?? []).filter((p) => p.at <= now && p.at > now - 30 * DAY).reduce((s, p) => s + p.amount, 0)),
      latePaymentChargesYtdQar: round(states.filter((x) => x.st.balance <= 0.5 && x.st.lastPaymentAt >= dohaMidnight(year)).reduce((s, x) => s + (x.inv.latePaymentCharge ?? 0), 0)),
      disputesOpen: disputes.length,
      disputedQar: round(disputes.reduce((s, x) => s + x.amount, 0)),
      topOverdue: [...owed].sort((a, b) => b[1].qar - a[1].qar).slice(0, 8).map(([id, v]) => ({ id, name: CLIENT[id]?.name, overdueQar: round(v.qar), invoices: v.invoices, oldestDaysOverdue: v.oldest })),
      rules: BILLING,
    };
  }

  invoices({ client = "", status = "", period = "", open = null, limit = 60 } = {}) {
    const now = Date.now();
    const cid = client ? clientOf(client)?.id ?? "?" : "";
    const list = this.#all()
      .invoices.filter((i) => i.issuedAt <= now && (!cid || i.client === cid) && (!period || i.period === period))
      .map((i) => invoiceView(i, now, false))
      .filter((i) => (!status || lower(i.status).includes(lower(status))) && (open === null || open === "" || (i.balance > 0.5) === (open === true || open === "true")));
    return { total: list.length, balanceQar: round(list.reduce((s, i) => s + i.balance, 0)), byStatus: tally(list, "status"), items: list.reverse().slice(0, Number(limit) || 60) };
  }

  invoice(id) {
    const inv = this.#all().invoice[id];
    return inv && inv.issuedAt <= Date.now() ? invoiceView(inv) : null;
  }

  disputes({ client = "", status = "", open = null } = {}) {
    const now = Date.now();
    const cid = client ? clientOf(client)?.id ?? "?" : "";
    const list = this.#all()
      .disputes.filter((x) => x.noticeAt <= now && (!cid || x.client === cid))
      .map((x) => disputeView(x, now))
      .filter((x) => (!status || lower(x.status) === lower(status)) && (open === null || open === "" || x.open === (open === true || open === "true")));
    return { total: list.length, open: list.filter((x) => x.open).length, disputedOpenQar: round(list.filter((x) => x.open).reduce((s, x) => s + x.amount, 0)), byStatus: tally(list, "status"), items: list.reverse(), rules: BILLING };
  }

  dispute(id) {
    const x = this.#all().dispute[id];
    return x && x.noticeAt <= Date.now() ? disputeView(x) : null;
  }

  agreements({ client = "", type = "", status = "" } = {}) {
    const now = Date.now();
    const cid = client ? clientOf(client)?.id ?? "?" : "";
    const list = this.#all()
      .agreements.filter((a) => (!cid || a.client === cid) && (!type || a.type === type))
      .map((a) => agreementView(a, now))
      .filter((a) => !status || lower(a.status).includes(lower(status)));
    return { total: list.length, byStatus: tally(list, "status"), renewalsDue: list.filter((a) => a.status === "Renewal decision due").map((a) => ({ id: a.id, client: a.clientName, noticeByAt: a.noticeByAt, daysToNotice: a.daysToNotice })), items: list, rules: AGREEMENT_RULES };
  }

  agreement(id) {
    const a = this.#all().agreement[id];
    if (!a) return null;
    const children = this.#all().agreements.filter((x) => x.parent === a.id).map((x) => agreementView(x));
    return { ...agreementView(a), subAgreements: children.length ? children : undefined };
  }

  works({ status = "", segment = "", client = "", upcoming = null, days = 0, limit = 60 } = {}) {
    const now = Date.now();
    const cid = client ? clientOf(client)?.id ?? "?" : "";
    const since = Number(days) ? now - Number(days) * DAY : 0;
    const list = this.#all()
      .works.filter((w) => w.notifiedAt <= now || w.windowStartAt > now)
      .filter((w) => (!segment || w.segment === segment) && (!cid || w.clients.includes(cid)) && w.windowEndAt >= since)
      .map((w) => workView(w, now))
      .filter((w) => (!status || lower(w.status) === lower(status)) && (upcoming === null || upcoming === "" || w.upcoming === (upcoming === true || upcoming === "true")));
    const n = Number(limit) || 60;
    return { total: list.length, upcoming: list.filter((w) => w.upcoming).length, shortNotice: list.filter((w) => w.shortNotice).length, byStatus: tally(list, "status"), items: upcoming === true || upcoming === "true" ? list.slice(0, n) : list.slice(-n).reverse(), rules: MAINTENANCE_RULES };
  }

  work(id) {
    const w = this.#all().work[id];
    return w ? workView(w, Date.now(), true) : null;
  }

  accessRequests({ status = "", client = "", site = "", days = 30, limit = 60 } = {}) {
    const now = Date.now();
    const cid = client ? clientOf(client)?.id ?? "?" : "";
    const list = this.#all()
      .access.filter((a) => a.requestedAt <= now && (!cid || a.client === cid) && (!site || a.site === site) && (a.slotEndAt >= now - Number(days || 30) * DAY))
      .map((a) => accessView(a, now))
      .filter((a) => !status || lower(a.status) === lower(status));
    return { total: list.length, pending: list.filter((a) => a.status === "Requested").length, byStatus: tally(list, "status"), items: list.reverse().slice(0, Number(limit) || 60), rules: ACCESS_RULES };
  }

  accessRequest(id) {
    const a = this.#all().accessById[id];
    return a && a.requestedAt <= Date.now() ? accessView(a) : null;
  }

  reviews({ client = "", period = "", status = "" } = {}) {
    const now = Date.now();
    const cid = client ? clientOf(client)?.id ?? "?" : "";
    const list = this.#all()
      .reviews.filter((r) => (!cid || r.client === cid) && (!period || r.period === period))
      .map((r) => reviewView(r, now))
      .filter((r) => !status || lower(r.status) === lower(status));
    return { total: list.length, byStatus: tally(list, "status"), items: list.reverse() };
  }

  review(id) {
    const r = this.#all().review[id];
    return r ? reviewView(r) : null;
  }

  claims({ status = "" } = {}) {
    const now = Date.now();
    const list = this.#all()
      .claims.filter((c) => c.raisedAt <= now)
      .map((c) => claimView(c, now))
      .filter((c) => !status || lower(c.status) === lower(status));
    return { total: list.length, claimedQar: round(list.reduce((s, c) => s + c.claimQar, 0)), recoveredQar: round(list.reduce((s, c) => s + c.recoveredQar, 0)), openQar: round(list.filter((c) => !c.outcome).reduce((s, c) => s + c.claimQar, 0)), byStatus: tally(list, "status"), items: list.reverse() };
  }

  claim(id) {
    const c = this.#all().claim[id];
    return c && c.raisedAt <= Date.now() ? claimView(c) : null;
  }

  /** The client-service picture (home page, Network today, the AI). */
  #serviceDesk(now = Date.now()) {
    const d = this.#all();
    const complaints = d.complaints.filter((c) => c.openedAt <= now);
    const open = complaints.filter((c) => complaintOpen(c, now));
    const invoices = d.invoices.filter((i) => i.issuedAt <= now).map((i) => invoiceState(i, now));
    const works = d.works.filter((w) => w.windowStartAt > now && w.windowStartAt < now + 7 * DAY && workStatus(w, now) !== "Cancelled");
    return {
      complaintsOpen: open.length,
      complaints7d: complaints.filter((c) => c.openedAt >= now - 7 * DAY).length,
      complaintsOverdue: open.filter((c) => now > c.resolveDueAt).length,
      complaintsEscalated: open.filter((c) => escalationOf(c, now) > 0).length,
      disputesOpen: d.disputes.filter((x) => disputeOpen(x, now)).length,
      disputedQar: round(d.disputes.filter((x) => disputeOpen(x, now)).reduce((s, x) => s + x.amount, 0)),
      arOutstandingQar: round(invoices.reduce((s, x) => s + x.balance, 0)),
      arOverdueQar: round(invoices.filter((x) => x.daysOverdue > 0).reduce((s, x) => s + x.balance, 0)),
      worksNext7d: works.length,
      worksShortNotice: works.filter((w) => w.notifiedAt <= now && w.shortNotice).length,
      accessPending: d.access.filter((a) => a.requestedAt <= now && accessStatus(a, now) === "Requested").length,
      accessToday: d.access.filter((a) => a.slotStartAt >= dohaMidnight(dohaDay(now)) && a.slotStartAt < dohaMidnight(dohaDay(now)) + DAY && accessStatus(a, now) !== "Rejected").length,
      renewalsDue: d.agreements.filter((a) => agreementStatus(a, now) === "Renewal decision due").length,
      claimsOpenQar: round(d.claims.filter((c) => c.raisedAt <= now && !(c.closedAt && c.closedAt <= now)).reduce((s, c) => s + c.claimQar, 0)),
    };
  }

  // ---------- for the AI and the orchestrator ----------

  /** What can be @mentioned: clients, open tickets and orders, recent incidents (services by search). */
  mentionables() {
    const d = this.#all();
    const now = Date.now();
    return [
      ...CLIENTS.map((c) => ({ type: "entity", id: `client:${c.id}`, label: c.name, detail: `${c.sector} · ${SLA_PROFILES[c.sla].label}`, group: "QNBN clients" })),
      ...d.tickets.filter((t) => t.status === "open").map((t) => ({ type: "entity", id: `ticket:${t.id}`, label: t.id, detail: `${t.priority} · ${CLIENT[t.client]?.short} · ${clip(t.title, 80)}`, group: "Open trouble tickets" })),
      ...d.orders.filter((o) => o.status === "open").map((o) => ({ type: "entity", id: `order:${o.id}`, label: o.id, detail: `${o.stage} · ${clip(o.title, 90)}`, group: "Orders in flight" })),
      ...d.incidents.slice(-8).map((i) => ({ type: "entity", id: `incident:${i.id}`, label: i.id, detail: clip(i.title, 90), group: "Major incidents" })),
      ...d.complaints.filter((c) => c.openedAt <= now && complaintOpen(c, now)).map((c) => ({ type: "entity", id: `complaint:${c.id}`, label: c.id, detail: `${complaintStatus(c, now)} · ${CLIENT[c.client]?.short} · ${clip(c.subject, 80)}`, group: "Open complaints" })),
      ...d.disputes.filter((x) => disputeOpen(x, now)).map((x) => ({ type: "entity", id: `dispute:${x.id}`, label: x.id, detail: `${CLIENT[x.client]?.short} · ${x.invoice} · ${qar(x.amount)}`, group: "Billing disputes" })),
      ...d.works.filter((w) => w.windowStartAt > now && w.windowStartAt < now + 21 * DAY && w.notifiedAt <= now).map((w) => ({ type: "entity", id: `work:${w.id}`, label: w.id, detail: `${dohaDay(w.windowStartAt)} · ${clip(w.title, 80)}`, group: "Planned works" })),
      ...d.agreements.filter((a) => a.type === "msfa").map((a) => ({ type: "entity", id: `agreement:${a.id}`, label: a.id, detail: `${CLIENT[a.client]?.short} · ${agreementStatus(a, now)}`, group: "Framework agreements", hidden: true })),
      ...d.invoices.filter((i) => i.issuedAt <= now && i.issuedAt > now - 75 * DAY).map((i) => ({ type: "entity", id: `invoice:${i.id}`, label: i.id, detail: `${CLIENT[i.client]?.short} · ${i.period} · ${qar(i.total)}`, group: "Invoices", hidden: true })),
      ...d.services.filter((s) => s.status !== "ceased").map((s) => ({ type: "entity", id: `service:${s.id}`, label: s.id, detail: s.name, group: "Fibre services", hidden: true })),
    ];
  }

  /** One record by its mention ID (client:, service:, order:, ticket:, incident:). */
  entity(ref) {
    const [kind, id] = String(ref ?? "").includes(":") ? String(ref).split(/:(.+)/) : [null, ref];
    if (kind === "client" || (!kind && CLIENT[id])) return this.client(id) && { type: "client", ...this.client(id) };
    if (kind === "service" || (!kind && this.#all().service[id])) return this.service(id) && { type: "service", ...this.service(id) };
    if (kind === "order" || (!kind && this.#all().order[id])) return this.order(id) && { type: "order", ...this.order(id) };
    if (kind === "ticket" || (!kind && this.#all().ticket[id])) return this.ticket(id) && { type: "ticket", ...this.ticket(id) };
    if (kind === "incident") {
      const i = this.#all().incidents.find((x) => x.id === id);
      return i ? { type: "incident", ...publicRecord(i) } : null;
    }
    const one = { complaint: (x) => this.complaint(x), invoice: (x) => this.invoice(x), dispute: (x) => this.dispute(x), agreement: (x) => this.agreement(x), work: (x) => this.work(x), access: (x) => this.accessRequest(x), review: (x) => this.review(x), claim: (x) => this.claim(x), opportunity: (x) => { const o = this.#all().opportunities.find((y) => y.id === x); return o ? publicRecord({ ...o, clientName: CLIENT[o.client]?.name }) : null; }, job: (x) => { const j = this.#all().jobs.find((y) => y.id === x); return j ? publicRecord(j) : null; } };
    const prefix = { CMP: "complaint", INV: "invoice", BD: "dispute", MSFA: "agreement", SFA: "agreement", PW: "work", AR: "access", SR: "review", DC: "claim", OP: "opportunity", FJ: "job" }[String(id).split("-")[0]];
    const type = one[kind] ? kind : !kind ? prefix : null;
    const found = type ? one[type](id) : null;
    return found ? { type, ...found } : null;
  }

  /** A compact picture for the AI's instructions. */
  summary() {
    const o = this.overview();
    const d = this.#all();
    const now = Date.now();
    return {
      services: o.services,
      mrc: qar(o.mrcQar),
      availability30: `${o.availability30}%`,
      qos: { r5: o.qos.r5.value, r6: o.qos.r6.value, credits: qar(o.qos.contractual.creditsQar) },
      openTickets: d.tickets.filter((t) => t.status === "open").sort((a, b) => PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority]).slice(0, 8).map((t) => ({ id: t.id, priority: t.priority, client: CLIENT[t.client]?.short, title: clip(t.title, 100), dueInH: t.frtDueAt ? round((t.frtDueAt - now) / H, 1) : null })),
      ordersAtRisk: d.orders.filter((x) => x.status === "open" && (x.atRisk || x.committedAt < now)).slice(0, 6).map((x) => ({ id: x.id, client: CLIENT[x.client]?.short, stage: x.stage, title: clip(x.title, 90), due: dohaDay(x.committedAt) })),
      liveIncidents: d.incidents.filter((i) => i.status === "open").map((i) => ({ id: i.id, title: i.title, servicesDown: i.servicesDown, clients: i.clients })),
      clientService: { ...o.clientService, arOverdue: qar(o.clientService.arOverdueQar), arOutstanding: qar(o.clientService.arOutstandingQar) },
      openComplaints: d.complaints.filter((c) => c.openedAt <= now && complaintOpen(c, now)).sort((a, b) => SEVERITIES.indexOf(b.severity) - SEVERITIES.indexOf(a.severity) || a.openedAt - b.openedAt).slice(0, 6).map((c) => ({ id: c.id, client: CLIENT[c.client]?.short, category: c.category, severity: c.severity, status: complaintStatus(c, now), subject: clip(c.subject, 90), ageDays: round((now - c.openedAt) / DAY, 1) })),
    };
  }
}

export const qnbn = new Qnbn();
export { publicRecord as qnbnRecord };
