// The 90-day history of QNBN's NOC, planning and executive tables in Microsoft Fabric (server/fabric-telecom-noc.js), from
// the same generated records as the app, Dynamics 365 and the rest of NetworkOps (server/qnbn-commercial.js
// buildQnbnRecords) and through the NOC modules' own functions, so the history ends where the live pages begin:
// - each cable's capacity every morning (capacity.js capacityModel on that day's services, orders in flight and the
//   operators' plans; the lit fibres follow the services on the cable),
// - each circuit's shared-route audit (resilience.js auditAll, failure rates from the major incidents known that day,
//   the day's cuts),
// - each client's health (client-health.js clientHealth) and the revenue assurance findings (revenue-assurance.js
//   findingsFrom), on QNBN's records as they stood that morning (recordsAt),
// - each GBI segment's capacity (international.js view, with the North Express Route in service from its commissioning
//   and the carriers' capacity activated over the period),
// - every major incident's restoration stage by stage (war-room.js factsFor and planFor, fitted to the incident's real
//   duration) and every shift handover (handover.js slotAt, the counts from the records at 07:00 and 19:00).
// Times are on the generator's calendar (its anchor day); the Net*() functions move them forward. Deterministic.
import { addWorkingDays, addWorkingHours, DAY, H, hash, round, seeded, SLA } from "./qnbn-data.js";
import { agreementStatus, agreementTerm, claimStatus, complaintStatus, disputeStatus, ESCALATION, escalationOf, invoiceState, reviewStatus, shiftDeep } from "./qnbn-commercial.js";
import { capacityRow, clientHealthRow, daysOf, findingRow, handoverRow, intlFigures, intlRow, need, NOC_TABLES, nocModules, peakShareOf, resilienceRow, stageRow } from "./fabric-telecom-noc.js";

const MIN = 60_000;
const S = "history";
const iso = (ms) => (typeof ms === "number" && Number.isFinite(ms) ? new Date(ms).toISOString() : null);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const plural = (n, word, many = `${word}s`) => `${Number(n).toLocaleString("en-US")} ${n === 1 ? word : many}`;
const dayKey = (ms) => new Date(ms + 3 * H).toISOString().slice(0, 10);
const pad = (n) => String(n).padStart(2, "0");
const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dohaLabel = (ms) => {
  const d = new Date(ms + 3 * H);
  return { time: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`, date: `${WEEKDAY[d.getUTCDay()]} ${d.getUTCDate()} ${MONTH[d.getUTCMonth()]}` };
};

// ---------- QNBN's records as they stood at a moment ----------
/** An order at `t`: its stages so far, and open until it was handed over or cancelled. */
function orderAt(o, t) {
  const stages = (o.stages ?? []).filter((s) => s.at <= t);
  const stage = stages.at(-1)?.stage ?? "Received";
  if (o.status === "cancelled" && o.cancelledAt != null && o.cancelledAt <= t) return { ...o, stages, stage, status: "cancelled" };
  if (o.status === "completed" && o.rfsAt != null && o.rfsAt <= t) return { ...o, stages };
  return { ...o, stages, stage, status: "open", rfsAt: null, supplyDays: null, delayDays: 0, compensationDays: 0, onTime: true };
}
const orderOpenAt = (o, t) => o.orderedAt <= t && !(o.status === "completed" && o.rfsAt != null && o.rfsAt <= t) && !(o.status === "cancelled" && o.cancelledAt != null && o.cancelledAt <= t);

/**
 * QNBN's generated records as server/qnbn.js would have shown them at `t` (times in epoch milliseconds): only what had
 * happened by then, each record's status at that moment (complaints, disputes, invoices, agreements, reviews and claims
 * through the commercial records' own status rules). It answers what client-health.js snapshot() reads, so the CEO's
 * health score and the revenue assurance checks run on it unchanged. `mirror`: the 90 days before the history are taken
 * to look like the history itself (its tickets, major incidents and complaints after `t` moved back by the span), so a
 * 90-day lookback is as full on the history's first morning as on its last.
 */
export function recordsAt(data, t, { mirror = false } = {}) {
  const past = (ms) => (typeof ms === "number" && ms <= t ? ms : null);
  const all = (items) => ({ total: items.length, items });
  const span = data.end - data.start;
  const ghosts = (list, when, keep = () => true) => (mirror ? list.filter((x) => when(x) > t && when(x) <= data.end && keep(x)).map((x) => shiftDeep(x, -span)) : []);
  const ticketList = [...data.tickets, ...ghosts(data.tickets, (x) => x.openedAt, (x) => x.restoredAt != null)];
  const incidentList = [...data.incidents, ...ghosts(data.incidents, (x) => x.openedAt)];
  const complaintList = [...data.complaints, ...ghosts(data.complaints, (x) => x.openedAt)];
  const orderOf = new Map(data.orders.filter((o) => o.service).map((o) => [o.service, o]));
  const services = [];
  for (const s of data.services) {
    const o = orderOf.get(s.id) ?? null;
    if (o && o.orderedAt > t) continue;
    let status;
    if (s.activatedOn != null && s.activatedOn <= t) status = s.ceasedOn != null && s.ceasedOn <= t ? "ceased" : s.status === "suspended" ? "suspended" : "active";
    else if (o && orderAt(o, t).status === "open") status = "pending";
    else continue;
    services.push({ ...s, status, activatedOn: past(s.activatedOn), ceasedOn: past(s.ceasedOn) });
  }
  const tickets = ticketList.filter((x) => x.openedAt <= t).map((x) => (x.restoredAt != null && x.restoredAt <= t ? x : { ...x, status: "open", restoredAt: null, resolution: null, frtHours: null, breach: false, hoursOver: 0, creditQar: 0, creditShare: 0 }));
  const incidents = incidentList.filter((i) => i.openedAt <= t).map((i) => (i.restoredAt != null && i.restoredAt <= t ? { ...i, status: "resolved", rfoSentAt: past(i.rfoSentAt) } : { ...i, status: "open", restoredAt: null, durationH: null, creditsQar: 0, recoveryQar: 0, rfoSentAt: null }));
  const orders = data.orders.filter((o) => o.orderedAt <= t).map((o) => orderAt(o, t));
  const complaints = complaintList
    .filter((c) => c.openedAt <= t)
    .map((c) => {
      const status = complaintStatus(c, t);
      const level = escalationOf(c, t);
      const done = ["Resolved", "Closed"].includes(status);
      return { ...c, acknowledgedAt: past(c.acknowledgedAt), investigatingAt: past(c.investigatingAt), resolvedAt: past(c.resolvedAt), closedAt: past(c.closedAt), escalations: (c.escalations ?? []).filter((e) => e.at <= t), rootCause: done ? (c.rootCause ?? null) : null, resolution: done ? (c.resolution ?? null) : null, compensationQar: done ? (c.compensationQar ?? 0) : 0, status, open: !done, escalation: level, escalationLabel: ESCALATION[level], overdue: !done && t > c.resolveDueAt, ageDays: round((t - c.openedAt) / DAY, 1) };
    });
  const disputes = data.disputes
    .filter((x) => x.noticeAt <= t)
    .map((x) => {
      const done = Boolean(x.resolvedAt && x.resolvedAt <= t);
      return { ...x, investigatingAt: past(x.investigatingAt), jointAt: past(x.jointAt), escalatedAt: past(x.escalatedAt), craAt: past(x.craAt), resolvedAt: past(x.resolvedAt), outcome: done ? x.outcome : null, creditAmount: done ? x.creditAmount : 0, creditNote: done ? x.creditNote : null, status: disputeStatus(x, t), open: !done, negotiationOverdue: !done && t > x.negotiationDueAt };
    });
  const invoices = data.invoices
    .filter((i) => i.issuedAt <= t)
    .map((inv) => {
      const st = invoiceState(inv, t);
      const disputed = Boolean(inv.disputeNoticeAt && inv.disputeNoticeAt <= t);
      return { ...inv, payments: (inv.payments ?? []).filter((p) => p.at <= t), credited: st.credited, creditedAt: st.credited ? inv.creditedAt : null, creditNote: st.credited ? inv.creditNote : null, dispute: disputed ? inv.dispute : null, disputeAmount: disputed ? inv.disputeAmount : 0, disputeNoticeAt: disputed ? inv.disputeNoticeAt : null, latePaymentCharge: st.balance <= 0.5 ? (inv.latePaymentCharge ?? 0) : 0, status: st.status, paid: st.paid, balance: st.balance, daysOverdue: st.daysOverdue, disputed: st.disputed, lastPaymentAt: st.lastPaymentAt, live: false };
    });
  const invoiceById = new Map(invoices.map((i) => [i.id, i]));
  const agreements = data.agreements.map((a) => {
    const term = a.type === "msfa" && a.commencedAt ? agreementTerm(a, t) : null;
    return { ...a, status: agreementStatus(a, t), ...(term ?? {}), daysToNotice: term ? Math.floor((term.noticeByAt - t) / DAY) : null };
  });
  const reviews = data.reviews.map((r) => {
    const status = reviewStatus(r, t);
    return { ...r, status, actions: status === "Held" ? r.actions : [] };
  });
  const claims = data.claims
    .filter((c) => c.raisedAt <= t)
    .map((c) => {
      const closed = Boolean(c.closedAt && c.closedAt <= t);
      return { ...c, status: claimStatus(c, t), acknowledgedAt: past(c.acknowledgedAt), negotiatingAt: past(c.negotiatingAt), closedAt: past(c.closedAt), outcome: closed ? c.outcome : null, recoveredQar: closed ? c.recoveredQar : 0 };
    });
  const permits = data.permits.map((p) => ({ ...p, state: p.endsAt < t ? "closed" : p.startsAt > t ? "upcoming" : "active" }));
  // Each client's availability over the last 30 days, as server/qnbn.js counts it: outage time on its active services.
  const since = t - 30 * DAY;
  const activeOf = new Map();
  for (const s of services) if (s.status === "active") (activeOf.get(s.client) ?? activeOf.set(s.client, new Set()).get(s.client)).add(s.id);
  const outage = new Map();
  for (const x of tickets) {
    if (!x.outage || x.excused || x.openedAt >= t) continue;
    const end = x.restoredAt ?? t;
    if (end <= since) continue;
    const mine = activeOf.get(x.client);
    if (!mine) continue;
    const hit = (x.services ?? [x.service]).filter((id) => mine.has(id)).length;
    if (hit) outage.set(x.client, (outage.get(x.client) ?? 0) + hit * (Math.min(end, t) - Math.max(x.openedAt, since)));
  }
  const summaries = data.clients.map((c) => {
    const n = activeOf.get(c.id)?.size ?? 0;
    const total = n * (t - since);
    return { id: c.id, name: c.name, short: c.short, sector: c.sector, type: c.type, sla: c.sla, services: n, availability30: total ? round(100 - ((outage.get(c.id) ?? 0) / total) * 100, 3) : 100 };
  });
  return {
    services: () => all(services),
    tickets: () => all(tickets),
    incidents: () => incidents,
    orders: () => all(orders),
    complaints: () => all(complaints),
    disputes: () => all(disputes),
    invoices: () => all(invoices),
    invoice: (id) => invoiceById.get(id) ?? null,
    agreements: () => all(agreements),
    reviews: () => all(reviews),
    claims: () => all(claims),
    permits: () => permits,
    jobs: ({ days = 7 } = {}) => data.jobs.filter((j) => j.dispatchedAt <= t && j.dispatchedAt >= t - days * DAY).map((j) => ({ ...j, arrivedAt: past(j.arrivedAt), completedAt: past(j.completedAt), status: j.completedAt != null && j.completedAt <= t ? "done" : j.arrivedAt != null && j.arrivedAt <= t ? "on site" : "dispatched" })),
    clients: () => summaries,
    client: (id) => ({ id, opportunities: (data.opportunities ?? []).filter((o) => o.client === id) }),
  };
}

// ---------- the daily tables ----------
/** Each cable's capacity on a morning: capacity.js's model on the services, orders in flight and operators' plans that day. */
function capacityDay(cap, data, net) {
  need(cap, ["capacityModel", "designLit", "fibresFor"], "capacity");
  const SVC = new Map(data.services.map((s) => [s.id, s]));
  // The live model counts active and ceased services (server/noc/capacity.js liveCapacityInput).
  const counted = data.services.filter((s) => ["active", "ceased"].includes(s.status) && s.activatedOn != null);
  const final = new Map();
  const changes = new Map();
  for (const s of counted) {
    const fibres = cap.fibresFor(s.product, s.connections ?? 1);
    if (!fibres) continue;
    for (const id of new Set(s.path ?? [])) {
      if (s.activatedOn <= data.end && !(s.ceasedOn != null && s.ceasedOn <= data.end)) final.set(id, (final.get(id) ?? 0) + fibres);
      const list = changes.get(id) ?? [];
      if (s.activatedOn > data.start && s.activatedOn <= data.end) list.push([s.activatedOn, fibres]);
      if (s.ceasedOn != null && s.ceasedOn > data.start && s.ceasedOn <= data.end) list.push([s.ceasedOn, -fibres]);
      changes.set(id, list);
    }
  }
  // The lit fibres the twin shows today, back in time with the fibres its services took and released since.
  const litAt = (seg, t) => {
    const base = cap.designLit(seg);
    const now = final.get(seg.id) ?? 0;
    if (!now) return base;
    const then = now - (changes.get(seg.id) ?? []).reduce((sum, [at, d]) => sum + (at > t ? d : 0), 0);
    return Math.round(base * clamp(then / now, 0.5, 1.25));
  };
  const cutAt = (id, t) => data.incidents.some((i) => i.segment === id && i.openedAt <= t && i.restoredAt > t);
  return (day) => {
    const t = day.at;
    const demand = data.orders
      .filter((o) => orderOpenAt(o, t))
      .map((o) => {
        const x = orderAt(o, t);
        const s = SVC.get(o.service);
        const path = s?.path?.length ? s.path : (o.feasibility?.route?.segments ?? o.newService?.path ?? []);
        return { id: o.id, service: o.service, client: o.client, clientName: o.client, product: o.product, connections: o.connections ?? 1, title: o.title, stage: x.stage, orderedAt: iso(o.orderedAt), committedAt: iso(o.committedAt), quoteQar: o.quoteQar ?? 0, mrc: o.mrc ?? 0, nrc: o.nrc ?? 0, rfsBuilding: Boolean(o.rfsBuilding), atRisk: Boolean(o.atRisk), aEnd: o.aEnd, bEnd: o.bEnd, path };
      });
    const services = counted.filter((s) => s.activatedOn <= t).map((s) => ({ id: s.id, client: s.client, product: s.product, connections: s.connections ?? 1, path: s.path ?? [], mrc: s.mrc ?? 0, activatedOn: iso(s.activatedOn), ceasedOn: s.ceasedOn != null && s.ceasedOn <= t ? iso(s.ceasedOn) : null }));
    const segments = net.segments.map((s) => ({ id: s.id, lit: litAt(s, t), status: cutAt(s.id, t) ? "cut" : "ok", faultKm: null }));
    const model = cap.capacityModel({ now: t, segments, demand, services }, { net });
    return model.cables.map((c) => capacityRow(c, t, S));
  };
}

/** Each circuit's shared-route audit on a morning: failure rates from the major incidents of the 90 days before (the
 * history's own, the part before it mirrored as recordsAt does), the day's cuts. */
function resilienceDay(res, data, net) {
  need(res, ["auditAll", "failureModel", "networkIndex"], "resilience");
  const idx = res.networkIndex(net);
  const span = data.end - data.start;
  return (day) => {
    const known = data.incidents.map((i) => (i.openedAt <= day.at ? { openedAt: iso(i.openedAt), durationH: i.restoredAt <= day.at ? i.durationH : null } : { openedAt: iso(i.openedAt - span), durationH: i.durationH }));
    const model = res.failureModel({ incidents: known, now: day.at, routeKm: idx.routeKm });
    const down = [...new Set(data.incidents.filter((i) => i.segment && i.openedAt < day.to && i.restoredAt > day.from).map((i) => i.segment))];
    const audit = res.auditAll({ idx, model, down });
    return audit.rows.map((r) => resilienceRow(r, model, day.at, S, { creditsQar: typeof res.creditsAt === "function" ? res.creditsAt([r], model.mttrHours) : null }));
  };
}

/** Every client's health on a morning (client-health.js clientHealth on the records as they stood). */
function healthDay(health) {
  need(health, ["clientHealth"], "client-health");
  return (day, records) => health.clientHealth({ records, now: day.at }).clients.map((c) => clientHealthRow(c, day.at, S));
}

const FIELDS = ["services", "invoices", "tickets", "incidents", "claims", "permits", "agreements", "complaints", "disputes", "jobs"];
// Why a finding no longer shows in the morning's run, by check (what changed in the records, or the scan moved on).
const CLEARED = {
  unbilled: "The billing period left the three-month scan",
  ceased: "The billing period left the three-month scan",
  tariff: "No longer off the tariff: the service ceased or was re-priced",
  credits: "The credit is older than the 90-day scan",
  claims: "Older than the 90-day scan with no claim on file",
  renewals: "The renewal review window passed",
  late: "Charged on a later invoice, or older than the 120-day scan",
};
/**
 * The revenue assurance run every morning (revenue-assurance.js findingsFrom on the records as they stood): a finding is
 * "found" the first morning it shows ("checked" on the history's first morning: it was there before), "updated" when its
 * amount moves by 15% (and QAR 1,000), "cleared" the morning the records no longer show it. The history's records share
 * one calendar, so no shift between invoices and services.
 */
function assuranceDay(assurance, health, data) {
  need(assurance, ["findingsFrom"], "revenue-assurance");
  need(health, ["snapshot"], "client-health");
  const open = new Map();
  let first = true;
  const claimed = (f, t) => data.claims.some((c) => c.raisedAt <= t && ((f.refs?.ticket && c.ticket === f.refs.ticket) || (f.refs?.incident && c.incident === f.refs.incident)));
  return (day, records) => {
    const d = health.snapshot({ records, now: day.at });
    const input = { now: day.at, shift: 0, lines: null };
    for (const k of FIELDS) input[k] = d[k] ?? [];
    const rows = [];
    const seen = new Set();
    for (const f of assurance.findingsFrom(input)) {
      seen.add(f.id);
      const known = open.get(f.id);
      let written = known?.written ?? null;
      if (!known) {
        rows.push(findingRow(f, first ? "checked" : "found", day.at, S));
        written = f.amountQar;
      } else if (Math.abs(f.amountQar - known.written) >= Math.max(1000, known.written * 0.15)) {
        rows.push(findingRow(f, "updated", day.at, S));
        written = f.amountQar;
      }
      open.set(f.id, { f, written });
    }
    for (const [id, { f }] of open) {
      if (seen.has(id)) continue;
      const outcome = f.type === "claims" && claimed(f, day.at) ? "Damage claim raised" : (CLEARED[f.type] ?? "No longer in the records");
      rows.push(findingRow(f, "cleared", day.at, S, { status: "cleared", outcome }));
      open.delete(id);
    }
    first = false;
    return rows;
  };
}

/**
 * Each GBI segment's capacity on a morning: international.js view() with the twin's cuts of that day (QNBN's backhaul and
 * the Abu Samra long-haul), the North Express Route (and the circuits on it) only from its commissioning, and the
 * carriers' capacity as it was activated over the period (a few 10G to 100G activations per segment, seeded).
 */
function intlDay(intl, data) {
  need(intl, ["view", "INTERNATIONAL"], "international");
  const { SEGMENTS, CIRCUITS, LOAD } = intl.INTERNATIONAL;
  const SEG = new Map(SEGMENTS.map((s) => [s.id, s]));
  const commissioned = intl.GBI_FACTS?.milestones?.find((m) => /North Express Route/i.test(m.text))?.date ?? "2026-11-09";
  const nerFrom = Date.parse(`${commissioned.slice(0, 10)}T00:00:00Z`) - 3 * H;
  const onNer = CIRCUITS.filter((c) => c.path.includes("NER") || c.protection?.includes("NER"));
  const pathKm = (path) => path.reduce((sum, id) => sum + (SEG.get(id)?.routeKm ?? 0), 0);
  const watched = new Set(SEGMENTS.flatMap((s) => s.twin ?? []));
  const steps = new Map(
    SEGMENTS.map((s) => {
      if (!(s.carriersGbps > 0)) return [s.id, []];
      const rand = seeded(hash(`gbi:carriers:${s.id}:${data.anchor}`));
      const n = 1 + Math.floor(rand() * 3);
      const out = [];
      let left = Math.round(s.carriersGbps * 0.22);
      for (let k = 0; k < n && left >= 10; k++) {
        const gbps = Math.min(left, [10, 10, 40, 100][Math.floor(rand() * 4)]);
        out.push({ at: data.start + (4 + rand() * 82) * DAY, gbps });
        left -= gbps;
      }
      return [s.id, out];
    }),
  );
  return (day) => {
    const cut = [...new Set(data.incidents.filter((i) => i.openedAt < day.to && i.restoredAt > day.from && watched.has(i.segment)).map((i) => i.segment))];
    const v = intl.view({ twin: { downSegments: () => cut }, now: day.at });
    const before = day.from < nerFrom;
    return v.segments
      .filter((s) => !(before && s.id === "NER"))
      .map((s) => {
        const base = SEG.get(s.id);
        const less = { gbps: 0, circuits: 0, qar: 0, carriersGbps: 0 };
        if (before) {
          for (const c of onNer) {
            if (c.path.includes(s.id)) {
              less.gbps += c.gbps;
              less.circuits += 1;
              less.qar += (c.monthlyQar * (base?.routeKm ?? 0)) / (pathKm(c.path) || 1);
            } else if (c.protection?.includes(s.id)) less.gbps += c.gbps;
          }
        }
        const later = (steps.get(s.id) ?? []).filter((x) => x.at > day.at).reduce((sum, x) => sum + x.gbps, 0);
        less.gbps += later;
        less.carriersGbps = later;
        less.qar += later * (base?.rateQar ?? 0);
        return intlRow(intlFigures(s, LOAD?.[s.id], { less }), day.at, S, { peakShare: peakShareOf(s.id, dayKey(day.at)) });
      });
  };
}

// ---------- the restoration stages of the major incidents ----------
// Where the hours beyond the runbook's plan went in QNBN's major incidents, by stage (the permit, the drive, the trench
// and the splicing take most), varied per incident.
const EXTRA_WEIGHT = { acknowledged: 0.02, located: 0.04, dispatched: 0.03, permit: 0.2, onsite: 0.15, excavated: 0.2, splicing: 0.28, tested: 0.05, restored: 0.03, generator: 0.3, resealed: 0.3, stopped: 0.1, protected: 0.2 };
/** Whole minutes per stage that add up to `total`: the war room's planned minutes, the rest shared by where it goes. */
export function fitMinutes(keys, plan, total, rand) {
  const planned = keys.map((k) => Math.max(1, Number(plan?.[k]) || 10));
  const sum = planned.reduce((a, b) => a + b, 0);
  let minutes;
  if (total >= sum) {
    const w = keys.map((k) => (EXTRA_WEIGHT[k] ?? 0.05) * (0.55 + rand() * 0.9));
    const sw = w.reduce((a, b) => a + b, 0) || 1;
    minutes = planned.map((p, i) => p + ((total - sum) * w[i]) / sw);
  } else minutes = planned.map((p) => (p * total) / sum);
  const out = minutes.map((m) => Math.max(1, Math.round(m)));
  const diff = total - out.reduce((a, b) => a + b, 0);
  const biggest = out.indexOf(Math.max(...out));
  out[biggest] += diff;
  return out;
}

function stagesHistory(wr, data) {
  need(wr, ["factsFor", "planFor"], "war-room");
  const rows = [];
  for (const mi of data.incidents) {
    if (!mi.restoredAt || mi.restoredAt > data.end) continue;
    const kind = mi.segment ? "cut" : "power";
    const lead = data.tickets.find((x) => x.incident === mi.id && x.otdrKm != null) ?? null;
    const permit = data.permits.find((p) => p.id === mi.permit) ?? null;
    const incident = { id: mi.id, kind, target: mi.segment ?? mi.site, at: iso(mi.openedAt), km: lead?.otdrKm ?? null, lat: mi.lat ?? null, lon: mi.lon ?? null, title: mi.title };
    const facts = wr.factsFor(incident, { mi: mi.id, permits: permit ? [{ ...permit, state: "active" }] : [] });
    const plan = wr.planFor(kind, facts);
    const work = plan.filter((s) => s.key !== "detected" && s.key !== "rfo");
    const total = Math.round((mi.restoredAt - mi.openedAt) / MIN);
    const minutes = fitMinutes(
      work.map((s) => s.key),
      facts.plan,
      total,
      seeded(hash(`restore:${mi.id}`)),
    );
    const x = { incident: mi.id, room: mi.id, kind, severity: wr.SEVERITY?.[kind] ?? "P1", segment: mi.segment ?? null, site: mi.site ?? null, title: mi.title, region: mi.region ?? facts.region ?? null };
    let at = mi.openedAt;
    plan.forEach((s, i) => {
      let started = at;
      let ended = at;
      let target = s.targetMin ?? null;
      let due = s.dueMin != null ? mi.openedAt + s.dueMin * MIN : null;
      if (s.key === "rfo") {
        if (!mi.rfoSentAt || mi.rfoSentAt > data.end) return;
        started = mi.restoredAt;
        ended = mi.rfoSentAt;
        due = addWorkingDays(mi.restoredAt, 5);
        target = Math.round((due - mi.restoredAt) / MIN);
      } else if (s.key !== "detected") {
        ended = started + minutes[work.indexOf(s)] * MIN;
        at = ended;
      }
      rows.push(stageRow(x, { key: s.key, label: s.label, seq: i + 1, startedAt: started, endedAt: ended, minutes: (ended - started) / MIN, targetMin: target, dueAt: due, owner: s.owner }, S));
    });
  }
  return rows;
}

// ---------- the shift handovers ----------
/**
 * The handover at every 07:00 and 19:00 of the history (handover.js slotAt: the rota's outgoing and incoming duty NOC
 * managers), with what it handed over counted from the records at that moment by the handover's own rules: open major
 * incidents and P1/P2 faults, repair deadlines in the incoming shift (the client's SLA or R6's 24 working hours) and
 * those already late, digging and degrading fibre on the trunks, planned works in the shift and works that open both
 * paths of a critical circuit at once. The narrative, delivery and acknowledgement follow the module's practice.
 */
function handoversHistory(ho, data, net) {
  need(ho, ["slotAt"], "handover");
  const LONG = new Set(net.segments.filter((s) => ["trunk", "long-haul"].includes(s.tier)).map((s) => s.id));
  const reachable = new Set((ho.DUTY_MANAGERS ?? []).filter((m) => m.upn).map((m) => m.name));
  const critical = (net.circuits ?? []).filter((c) => c.criticality === "critical" && c.protection?.length);
  const rows = [];
  for (let t = data.start + 7 * H; t < data.end; t += 12 * H) {
    const s = ho.slotAt(t);
    const until = s.incoming.end;
    const open = data.tickets.filter((x) => x.openedAt <= t && !(x.restoredAt != null && x.restoredAt <= t));
    const majors = data.incidents.filter((i) => i.openedAt <= t && i.restoredAt > t);
    const faults = open.filter((x) => ["P1", "P2"].includes(x.priority) && x.outage && !x.incident);
    const deadlines = open
      .filter((x) => x.outage && !x.excused)
      .map((x) => Math.min(x.frtDueAt ?? Infinity, addWorkingHours(x.openedAt, SLA.frtWorkingHours)))
      .filter((due) => due <= until);
    const late = deadlines.filter((due) => due < t).length;
    const digs = data.permits.filter((p) => p.startsAt <= t && p.endsAt > t && LONG.has(p.segment) && (p.risk >= 0.7 || p.distanceM <= 10)).length;
    const drifting = new Set(data.tickets.filter((x) => x.segment && ["splice", "water"].includes(x.cause) && t >= x.openedAt - (x.cause === "water" ? 72 : 30) * H && t < x.openedAt).map((x) => x.segment)).size;
    const works = (data.works ?? []).filter((w) => w.windowStartAt < until && w.windowEndAt + (w.overranMin ?? 0) * MIN > s.incoming.start && !(w.outcome === "Cancelled" && w.cancelledAt != null && w.cancelledAt <= t));
    let conflicts = 0;
    for (let i = 0; i < works.length; i++)
      for (let j = i + 1; j < works.length; j++) {
        const [a, b] = [works[i], works[j]];
        if (!a.segment || !b.segment || a.windowStartAt >= b.windowEndAt || b.windowStartAt >= a.windowEndAt) continue;
        if (critical.some((c) => (c.path.includes(a.segment) && c.protection.includes(b.segment)) || (c.path.includes(b.segment) && c.protection.includes(a.segment)))) conflicts++;
      }
    const rand = seeded(hash(`handover:${s.key}`));
    const night = s.incoming.kind === "night";
    const when = night ? "tonight" : "today";
    const count = { incidents: majors.length + Math.min(8, faults.length), deadlines: Math.min(10, deadlines.length), lateDeadlines: Math.min(10, late), risks: Math.min(10, Math.min(4, digs) + drifting), works: works.length, conflicts, approvals: Math.floor(rand() * 3), openTickets: open.length, p1: open.filter((x) => x.priority === "P1").length, p2: open.filter((x) => x.priority === "P2").length };
    const headline = majors.length
      ? `${majors[0].title} still open: ${plural(majors[0].servicesDown, "service")} down, ${plural(majors[0].servicesRerouted, "service")} on their diverse route`
      : conflicts
        ? `${night ? "Tonight's" : "Today's"} works open both paths of a critical circuit at once: one must move`
        : late
          ? `${plural(late, "fault")} past the repair deadline, ${plural(deadlines.length - late, "more")} due this shift`
          : deadlines.length
            ? `${plural(deadlines.length, "repair deadline")} in your shift, ${plural(works.length, "works item")} ${when}`
            : `Quiet handover: no major incident, ${plural(works.length, "works item")} ${when}`;
    const trigger = rand() < 0.04 ? "catch-up" : "schedule";
    const acked = rand() >= 0.02;
    const ackAt = acked ? s.at + Math.round((night ? 4 + rand() * 36 : 3 + rand() * 22) * MIN) : null;
    const label = dohaLabel(s.at);
    const f = {
      id: `HO-${s.key.slice(2, 10).replace(/-/g, "")}-${s.key.slice(11)}00`,
      slot: { at: s.at, label: `${label.time} handover · ${label.date}` },
      outgoing: { label: s.outgoing.label, crew: s.outgoing.manager.crew, manager: s.outgoing.manager.name },
      incoming: { label: s.incoming.label, crew: s.incoming.manager.crew, manager: s.incoming.manager.name },
      trigger,
      narrative: rand() < 0.92 ? "ai" : "rules",
      headline,
      counts: count,
      email: "sent",
      teams: reachable.has(s.incoming.manager.name) ? "sent" : "not-reachable",
      ack: acked ? { by: s.incoming.manager.name, at: ackAt } : null,
    };
    rows.push(handoverRow(f, acked ? "acknowledged" : "written", s.at, S));
  }
  return rows;
}

// ---------- all of it ----------
/**
 * The history of the NOC tables for generated records (`data`: buildQnbnRecords, `net`: the twin's NETWORK). `modules`:
 * the NOC modules (nocModules(); a test passes its own). A table whose module cannot run is left empty and listed in
 * `skipped` with the reason; the others are unaffected.
 */
export async function nocHistory({ data, net, modules = null } = {}) {
  const m = modules ?? (await nocModules());
  const rows = Object.fromEntries(Object.keys(NOC_TABLES).map((name) => [name, []]));
  const skipped = [];
  const failed = (table, error) => {
    rows[table] = [];
    skipped.push({ table, reason: String(error?.message ?? error).slice(0, 300) });
  };
  const daily = [];
  const make = (table, build, reads = null) => {
    try {
      daily.push({ table, run: build(), reads });
    } catch (error) {
      failed(table, error);
    }
  };
  make("NetCableCapacity", () => capacityDay(m.capacity, data, net));
  make("NetResilience", () => resilienceDay(m.resilience, data, net));
  // The health score's 90-day lookbacks read the mirrored records (as full on the first morning as on the last); the
  // revenue assurance run reads them as they were, so what it finds appears when it happened.
  make("NetClientHealth", () => healthDay(m.health), "mirror");
  make("NetRevenueAssurance", () => assuranceDay(m.assurance, m.health, data), "plain");
  make("NetIntlCapacity", () => intlDay(m.international, data));
  for (const day of daysOf(data.start, data.end)) {
    const live = daily.filter((x) => !skipped.some((s) => s.table === x.table));
    if (!live.length) break;
    const reads = { mirror: null, plain: null };
    for (const x of live) {
      if (x.reads && !reads[x.reads]) reads[x.reads] = recordsAt(data, day.at, { mirror: x.reads === "mirror" });
      try {
        rows[x.table].push(...x.run(day, x.reads ? reads[x.reads] : null));
      } catch (error) {
        failed(x.table, error);
      }
    }
  }
  try {
    rows.NetRestoreStages = stagesHistory(m.warRoom, data);
  } catch (error) {
    failed("NetRestoreStages", error);
  }
  try {
    rows.NetHandovers = handoversHistory(m.handover, data, net);
  } catch (error) {
    failed("NetHandovers", error);
  }
  return { rows, skipped, errors: m.errors ?? {} };
}

/** The history rows of the NOC tables, keyed by table (the backfill merges them with telecomHistoryRows). */
export async function nocHistoryRows(args) {
  return (await nocHistory(args)).rows;
}
