// QNBN's NOC, planning and executive features (server/noc/*) in Microsoft Fabric (NetworkOps): the fibre capacity of every
// cable, the shared-route audit of every circuit, every client's health, international capacity through GBI (one snapshot
// a day of each), the revenue assurance findings, the stages of every major incident's restoration and every shift
// handover. The same row shapes serve the 90-day history (server/fabric-telecom-noc-history.js, from the same generator as
// the app) and the live stream (server/fabric-telecom-noc-feed.js, from the NOC services). Like every NetworkOps table,
// each has a Source column ("history" or "live") and a Net*() timeline function that moves the history to end yesterday.
// The NOC modules are read through guarded dynamic imports (nocModules): one that is missing or broken never stops the
// rest of Fabric.
import { CLIENTS, DAY, H, hash, round, seeded } from "./qnbn-data.js";

export const NOC_TABLES = {
  NetCableCapacity: {
    doc: "Fibre capacity of every cable, one snapshot a day (06:00 Doha in the history, the app's own today): fibres lit, reserved for the orders in flight and the operators' 5G plans, held for repairs and spare, the share committed, growth over the last 90 days and the months until the cable runs out, from network planning's capacity model. Latest: arg_max(Timestamp, *) by Segment",
    time: "Timestamp",
    columns: [["Timestamp", "datetime"], ["Segment", "string"], ["Route", "string"], ["FromSite", "string"], ["ToSite", "string"], ["Tier", "string"], ["Ring", "string"], ["LengthKm", "real"], ["Status", "string"], ["Fibres", "int"], ["Lit", "int"], ["ReservedOrders", "int"], ["ReservedPlans", "int"], ["Reserved", "int"], ["Held", "int"], ["Committed", "int"], ["Spare", "int"], ["Short", "int"], ["UtilisationPct", "real"], ["MonthlyNetAdds", "real"], ["GrowthQuarterPct", "real"], ["MonthsToExhaustion", "real"], ["ExhaustionAt", "datetime"], ["Orders", "int"], ["Plans", "int"], ["Circuits", "int"], ["CriticalCircuits", "int"], ["RevenuePerFibreQar", "real"], ["PipelineQar", "real"], ["Hot", "bool"], ["Severity", "string"], ["Reason", "string"], ["Source", "string"]],
  },
  NetResilience: {
    doc: "The shared-route (SRLG) audit of every circuit, one snapshot a day: whether its protection shares a cable, a duct, a central office or the landing station with its main path (or it has no protection), the most severe shared element, the score (criticality × severity × monthly value), expected availability and outage minutes a year from the failure rates of the last 90 days, and whether a cut took it down or onto its diverse route that day. Latest: arg_max(Timestamp, *) by CircuitId",
    time: "Timestamp",
    columns: [["Timestamp", "datetime"], ["CircuitId", "string"], ["Client", "string"], ["Type", "string"], ["Bandwidth", "string"], ["Criticality", "string"], ["MonthlyQar", "real"], ["FromSite", "string"], ["ToSite", "string"], ["Protected", "bool"], ["SharedKind", "string"], ["SharedElement", "string"], ["Badges", "string"], ["SharedElements", "int"], ["Severity", "real"], ["Score", "int"], ["Rank", "int"], ["AvailabilityPct", "real"], ["OutageMinYear", "real"], ["CutsPer100KmYear", "real"], ["MttrHours", "real"], ["CreditsAtMttrQar", "real"], ["Status", "string"], ["RecordGap", "bool"], ["Source", "string"]],
  },
  NetClientHealth: {
    doc: "Every QNBN client's health, one snapshot a day: the score (0 to 100) and its tier (healthy, watch, at risk), the drivers that cost it points (availability, outages and breaches, credits, complaints, disputes, overdue invoices, service reviews, renewal, growth), annual revenue and the revenue at risk, with the figures behind it. Latest: arg_max(Timestamp, *) by ClientId",
    time: "Timestamp",
    columns: [["Timestamp", "datetime"], ["ClientId", "string"], ["Client", "string"], ["Sector", "string"], ["Segment", "string"], ["Tier", "string"], ["TierLabel", "string"], ["Score", "int"], ["PointsLost", "real"], ["Bonus", "real"], ["TopDriver", "string"], ["Drivers", "dynamic"], ["Services", "int"], ["MrcQar", "real"], ["ArrQar", "real"], ["RevenueAtRiskQar", "real"], ["ExposurePct", "real"], ["AvailabilityPct", "real"], ["AvailabilityTargetPct", "real"], ["Breaches90", "int"], ["Majors90", "int"], ["Credits90Qar", "real"], ["ComplaintsOpen", "int"], ["DisputesOpen", "int"], ["OverdueQar", "real"], ["Csat", "real"], ["Nps", "int"], ["RenewalDays", "int"], ["GrowthPct", "real"], ["AccountManager", "string"], ["Source", "string"]],
  },
  NetRevenueAssurance: {
    doc: "Revenue assurance findings as they move: found by the seven checks (live but not billed, billed after ceasing, off the published tariff, avoidable service credits, damage claims not raised, renewals on legacy prices, late-payment charges not applied), the QAR at stake and its owner, checked each day, put in recovery, recovered, dismissed, or cleared when the records no longer show the gap. Latest state: arg_max(Timestamp, *) by FindingId",
    time: "Timestamp",
    columns: [["Timestamp", "datetime"], ["FindingId", "string"], ["Event", "string"], ["Status", "string"], ["Type", "string"], ["TypeLabel", "string"], ["Direction", "string"], ["ClientId", "string"], ["Client", "string"], ["Sector", "string"], ["Title", "string"], ["AmountQar", "real"], ["Recurring", "bool"], ["MonthlyQar", "real"], ["Basis", "string"], ["OwnerTeam", "string"], ["Owner", "string"], ["Agent", "string"], ["Since", "datetime"], ["Reference", "string"], ["Outcome", "string"], ["RecoveredQar", "real"], ["By", "string"], ["Source", "string"]],
  },
  NetIntlCapacity: {
    doc: "International capacity through Gulf Bridge International (GBI, part of QNBN Group), one snapshot a day per segment (the GBI Cable System's Gulf Ring, north trunk, branches and east leg, MENA, the North Express Route, QNBN's landing backhaul and the Abu Samra terrestrial route): design and lit Tbps, the capacity provisioned (circuits, protection and carriers' IRUs), utilisation, peak traffic, spare, circuits, monthly revenue and status. Latest: arg_max(Timestamp, *) by SegmentId",
    time: "Timestamp",
    columns: [["Timestamp", "datetime"], ["SegmentId", "string"], ["Segment", "string"], ["System", "string"], ["Kind", "string"], ["Group", "string"], ["FromNode", "string"], ["ToNode", "string"], ["LengthKm", "real"], ["FibrePairs", "int"], ["DesignTbps", "real"], ["LitTbps", "real"], ["ProvisionedGbps", "real"], ["UtilisationPct", "real"], ["PeakTrafficGbps", "real"], ["PeakUtilisationPct", "real"], ["SpareGbps", "real"], ["Circuits", "int"], ["CarriersGbps", "real"], ["MonthlyQar", "real"], ["Status", "string"], ["Source", "string"]],
  },
  NetRestoreStages: {
    doc: "Every major incident's restoration stage by stage, as the war room runs QNBN's runbook (detected, acknowledged, located, dispatched, emergency dig permit, on site, excavated, splicing, tested, restored, reason-for-outage report): when each started and ended, its minutes against the runbook's target, the P1 deadlines and who owned it. One row per stage when it ends; latest: arg_max(Timestamp, *) by IncidentId, Stage",
    time: "Timestamp",
    columns: [["Timestamp", "datetime"], ["IncidentId", "string"], ["WarRoom", "string"], ["Kind", "string"], ["Severity", "string"], ["Segment", "string"], ["Site", "string"], ["Title", "string"], ["Stage", "string"], ["StageLabel", "string"], ["Seq", "int"], ["StartedAt", "datetime"], ["EndedAt", "datetime"], ["Minutes", "real"], ["TargetMin", "real"], ["OverMin", "real"], ["Late", "bool"], ["DueAt", "datetime"], ["DueMet", "bool"], ["Owner", "string"], ["OwnerKind", "string"], ["OwnerTitle", "string"], ["Region", "string"], ["Event", "string"], ["Source", "string"]],
  },
  NetHandovers: {
    doc: "Every NOC shift handover (07:00 and 19:00 Doha, four crews on 12-hour shifts): the outgoing and incoming duty NOC managers, what was handed over (open incidents, repair deadlines in the shift and those already late, risks, planned works and conflicts, approvals waiting, open tickets), whether the AI wrote it, its delivery by email and Teams and when the incoming manager acknowledged it. Latest state: arg_max(Timestamp, *) by HandoverId",
    time: "Timestamp",
    columns: [["Timestamp", "datetime"], ["HandoverId", "string"], ["Event", "string"], ["SlotAt", "datetime"], ["Slot", "string"], ["OutgoingShift", "string"], ["OutgoingCrew", "string"], ["OutgoingManager", "string"], ["IncomingShift", "string"], ["IncomingCrew", "string"], ["IncomingManager", "string"], ["Trigger", "string"], ["Narrative", "string"], ["Headline", "string"], ["Incidents", "int"], ["Deadlines", "int"], ["LateDeadlines", "int"], ["Risks", "int"], ["Works", "int"], ["Conflicts", "int"], ["Approvals", "int"], ["OpenTickets", "int"], ["P1", "int"], ["P2", "int"], ["EmailStatus", "string"], ["TeamsStatus", "string"], ["AcknowledgedAt", "datetime"], ["AcknowledgedBy", "string"], ["AckMinutes", "real"], ["Source", "string"]],
  },
};
/** Their timeline functions: the history moved to end yesterday, then today's live rows. */
export const NOC_TIMELINE = { NetCapacityDaily: "NetCableCapacity", NetResilienceDaily: "NetResilience", NetClientHealthDaily: "NetClientHealth", NetAssuranceFindings: "NetRevenueAssurance", NetIntlDaily: "NetIntlCapacity", NetRestoreTimeline: "NetRestoreStages", NetShiftHandovers: "NetHandovers" };
/** The tables written once a day (a snapshot of every cable, circuit, client and GBI segment). */
export const NOC_DAILY = ["NetCableCapacity", "NetResilience", "NetClientHealth", "NetIntlCapacity"];
/** The hour of the day (Doha) the history's daily snapshots are taken, and after which the app takes today's. */
export const SNAPSHOT_HOUR = 6;

const CLIENT = Object.assign(Object.create(null), Object.fromEntries(CLIENTS.map((c) => [c.id, c])));
const toMs = (v) => (v == null || v === "" ? null : typeof v === "number" ? (Number.isFinite(v) ? v : null) : Number.isFinite(Date.parse(v)) ? Date.parse(v) : null);
const iso = (v) => {
  const ms = toMs(v);
  return ms == null ? null : new Date(ms).toISOString();
};
const num = (v, d = 2) => (v == null || !Number.isFinite(Number(v)) ? null : round(Number(v), d));

// ---------- the NOC modules, read when needed (never at import: a module being built or broken stops nothing) ----------
const MODULES = { capacity: "./noc/capacity.js", resilience: "./noc/resilience.js", health: "./noc/client-health.js", assurance: "./noc/revenue-assurance.js", international: "./noc/international.js", handover: "./noc/handover.js", warRoom: "./noc/war-room.js" };
/** The NOC modules by short name (null when one cannot be loaded; `errors` says why). */
export async function nocModules(names = Object.keys(MODULES)) {
  const out = { errors: {} };
  await Promise.all(
    names.map(async (name) => {
      try {
        out[name] = await import(MODULES[name]);
      } catch (error) {
        out[name] = null;
        out.errors[name] = String(error?.message ?? error).slice(0, 300);
      }
    }),
  );
  return out;
}
/** The functions a table needs from a module, or an error saying which are missing. */
export function need(mod, names, label) {
  if (!mod) throw new Error(`server/noc/${label}.js is not available`);
  const missing = names.filter((n) => mod[n] == null);
  if (missing.length) throw new Error(`server/noc/${label}.js has no ${missing.join(", ")}`);
  return mod;
}

// ---------- rows (the history and the live stream use the same shapes) ----------
/** A cable of the capacity model (server/noc/capacity.js capacityModel). */
export function capacityRow(c, at, source = "live") {
  const f = c.fibres ?? {};
  const count = (x) => (Array.isArray(x) ? x.length : Number(x) || 0);
  return { Timestamp: iso(at), Segment: c.id, Route: c.name, FromSite: c.fromName ?? c.from ?? null, ToSite: c.toName ?? c.to ?? null, Tier: c.tier, Ring: c.ring ?? null, LengthKm: c.lengthKm, Status: c.status ?? "ok", Fibres: f.total, Lit: f.lit, ReservedOrders: f.reservedOrders ?? 0, ReservedPlans: f.reservedPlans ?? 0, Reserved: f.reserved ?? 0, Held: f.held ?? 0, Committed: f.committed ?? 0, Spare: f.spare ?? 0, Short: f.short ?? 0, UtilisationPct: num((f.utilisation ?? 0) * 100), MonthlyNetAdds: num(c.growth?.monthlyNetAdds ?? 0), GrowthQuarterPct: num(c.growth?.quarterPct ?? 0, 1), MonthsToExhaustion: num(c.exhaustion?.months, 1), ExhaustionAt: iso(c.exhaustion?.at), Orders: count(c.orders), Plans: count(c.plans), Circuits: c.circuits?.total ?? 0, CriticalCircuits: c.circuits?.critical ?? 0, RevenuePerFibreQar: c.revenue?.perFibreMonthQar ?? 0, PipelineQar: Math.round(c.revenue?.pipelineQar ?? 0), Hot: Boolean(c.hot), Severity: c.severity ?? null, Reason: c.reasons?.[0] ?? null, Source: source };
}

// The resilience audit's words (server/noc/resilience.js BADGE_LABEL) for the most severe shared element.
const SHARED_LABEL = { cable: "Same cable", duct: "Same duct", site: "Same CO/POP", landing: "Same landing station", unprotected: "No protection" };
const BADGE_TEXT = { "same-cable": "Same cable", "same-duct": "Same duct", "same-co": "Same CO/POP", "same-landing": "Same landing station", "no-protection": "No protection", "record-gap": "Record gap" };
/** A circuit of the shared-route audit (resilience.js auditAll), with the failure model it was scored on. */
export function resilienceRow(r, model, at, source = "live", { status = null, creditsQar = null } = {}) {
  const risks = (r.risks ?? []).filter((x) => x.kind !== "record");
  const top = [...risks].sort((a, b) => b.severity - a.severity)[0] ?? null;
  return { Timestamp: iso(at), CircuitId: r.id, Client: r.client, Type: r.type ?? null, Bandwidth: r.bandwidth ?? null, Criticality: r.criticality, MonthlyQar: r.monthlyQar ?? 0, FromSite: r.endNames?.[0] ?? r.ends?.[0] ?? null, ToSite: r.endNames?.[1] ?? r.ends?.[1] ?? null, Protected: Boolean(r.protection ?? r.protected), SharedKind: top ? (SHARED_LABEL[top.kind] ?? top.kind) : "None", SharedElement: top && top.kind !== "unprotected" ? top.id : null, Badges: (r.badges ?? []).map((b) => BADGE_TEXT[b] ?? b).join(" · ") || null, SharedElements: risks.length, Severity: num(r.severity ?? 0, 3), Score: r.score ?? 0, Rank: r.rank ?? null, AvailabilityPct: num(r.availability?.availabilityPct, 5), OutageMinYear: num(r.availability?.outageMinYear), CutsPer100KmYear: num(model?.cutsPer100KmYear), MttrHours: num(model?.mttrHours, 1), CreditsAtMttrQar: creditsQar == null ? null : Math.round(creditsQar), Status: status ?? r.live ?? "up", RecordGap: Boolean(r.gap), Source: source };
}

/** A client of the health score (client-health.js healthOf). */
export function clientHealthRow(h, at, source = "live") {
  const drivers = (h.drivers ?? []).filter((d) => d.points > 0).sort((a, b) => b.points - a.points);
  const k = h.kpis ?? {};
  return { Timestamp: iso(at), ClientId: h.id, Client: h.name, Sector: h.sector ?? null, Segment: h.segmentLabel ?? h.segment ?? null, Tier: h.tier, TierLabel: h.tierLabel ?? h.tier, Score: h.score, PointsLost: num(h.lost ?? 0, 1), Bonus: num(h.bonus ?? 0, 1), TopDriver: drivers[0]?.label ?? "None", Drivers: drivers.map(({ key, label, points }) => ({ key, label, points })), Services: h.services ?? 0, MrcQar: Math.round(h.mrcQar ?? 0), ArrQar: Math.round(h.arrQar ?? 0), RevenueAtRiskQar: Math.round(h.revenueAtRiskQar ?? 0), ExposurePct: num((h.exposure ?? 0) * 100, 1), AvailabilityPct: num(k.availability30, 3), AvailabilityTargetPct: num(k.availabilityTarget, 2), Breaches90: k.breaches90 ?? 0, Majors90: k.majors90 ?? 0, Credits90Qar: Math.round(k.credits90Qar ?? 0), ComplaintsOpen: k.complaintsOpen ?? 0, DisputesOpen: k.disputesOpen ?? 0, OverdueQar: Math.round(k.overdueQar ?? 0), Csat: num(k.csat, 2), Nps: k.nps ?? null, RenewalDays: h.renewal?.daysToNotice ?? null, GrowthPct: num(k.growthPct, 1), AccountManager: h.accountManager ?? null, Source: source };
}

/** A revenue assurance finding (revenue-assurance.js findingsFrom / revenueAssurance) at one of its events. */
export function findingRow(f, event, at, source = "live", { status = null, by = null, recoveredQar = null, outcome = null } = {}) {
  const c = CLIENT[f.client] ?? null;
  const refs = f.refs ?? {};
  const first = (x) => (Array.isArray(x) ? (x[0] ?? null) : (x ?? null));
  const reference = first(refs.invoice) ?? first(refs.service) ?? first(refs.ticket) ?? first(refs.incident) ?? first(refs.agreement) ?? first(refs.invoices) ?? first(refs.services) ?? null;
  return { Timestamp: iso(at), FindingId: f.id, Event: event, Status: status ?? f.status ?? "open", Type: f.type, TypeLabel: f.typeLabel ?? f.type, Direction: f.direction ?? null, ClientId: f.client ?? null, Client: f.clientName ?? c?.name ?? null, Sector: c?.sector ?? null, Title: f.title, AmountQar: num(f.amountQar ?? 0), Recurring: Boolean(f.recurring), MonthlyQar: num(f.monthlyQar), Basis: f.basis ?? null, OwnerTeam: f.owner?.team ?? null, Owner: f.owner?.person ?? null, Agent: f.owner?.agentName ?? f.owner?.agent ?? null, Since: iso(f.since), Reference: reference, Outcome: outcome, RecoveredQar: num(recoveredQar ?? f.recovery?.recoveredQar), By: by, Source: source };
}

/**
 * A GBI segment's figures for the day: international.js view()'s segment row (status, the capacity added while circuits
 * are restored onto it) on the segment's load (INTERNATIONAL.LOAD), less what the day did not have yet (`less`).
 */
export function intlFigures(s, load, { less = {} } = {}) {
  const l = load ?? {};
  const lit = (s.litTbps ?? 0) * 1000;
  const provisioned = Math.max(0, (l.used ?? (s.usedTbps ?? 0) * 1000) + (s.addedGbps ?? 0) - (less.gbps ?? 0));
  return { id: s.id, name: s.name, system: s.system, kind: s.kind, group: s.group ?? null, fromName: s.fromName ?? s.from, toName: s.toName ?? s.to, lengthKm: s.lengthKm, pairs: s.pairs ?? null, designTbps: s.designTbps, litTbps: s.litTbps, provisionedGbps: round(provisioned, 1), utilisation: lit ? provisioned / lit : 0, spareGbps: Math.max(0, Math.round(lit - provisioned)), circuits: Math.max(0, (l.circuits ?? s.circuits ?? 0) - (less.circuits ?? 0)), carriersGbps: Math.max(0, (s.carriersGbps ?? 0) - (less.carriersGbps ?? 0)), monthlyQar: Math.max(0, Math.round((s.monthlyQar ?? 0) - (less.qar ?? 0))), status: s.status ?? "ok" };
}
/** The busiest hour's traffic as a share of what is provisioned on a GBI segment that day (deterministic per segment and day). */
export function peakShareOf(segmentId, day) {
  const base = 0.56 + 0.14 * seeded(hash(`gbi:peak:${segmentId}`))();
  const rand = seeded(hash(`gbi:peak:${segmentId}:${day}`));
  rand();
  const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
  // Friday and Saturday evenings carry the most streaming and gaming over the subsea routes.
  const weekend = weekday === 5 || weekday === 6 ? 0.025 : 0;
  return round(Math.min(0.97, base + weekend + (rand() - 0.5) * 0.06), 3);
}
/** A GBI segment's day (intlFigures). */
export function intlRow(x, at, source = "live", { peakShare = 0.65 } = {}) {
  const peak = x.status === "down" ? 0 : x.provisionedGbps * peakShare;
  const lit = (x.litTbps ?? 0) * 1000;
  return { Timestamp: iso(at), SegmentId: x.id, Segment: x.name, System: x.system, Kind: x.kind, Group: x.group, FromNode: x.fromName, ToNode: x.toName, LengthKm: x.lengthKm, FibrePairs: x.pairs, DesignTbps: x.designTbps, LitTbps: x.litTbps, ProvisionedGbps: x.provisionedGbps, UtilisationPct: num(x.utilisation * 100, 1), PeakTrafficGbps: round(peak, 1), PeakUtilisationPct: lit ? num((100 * peak) / lit, 1) : null, SpareGbps: x.spareGbps, Circuits: x.circuits, CarriersGbps: x.carriersGbps, MonthlyQar: x.monthlyQar, Status: x.status, Source: source };
}

/**
 * One stage of a major incident's restoration. `x`: the incident ({ incident, room, kind, severity, segment, site, title,
 * region }); `st`: the stage ({ key, label, seq, startedAt, endedAt, minutes, targetMin, dueAt, owner }), times in ms or ISO.
 */
export function stageRow(x, st, source = "live") {
  const ended = toMs(st.endedAt);
  const due = toMs(st.dueAt);
  const minutes = Number(st.minutes) || 0;
  const target = st.targetMin == null ? null : Number(st.targetMin);
  return { Timestamp: iso(ended), IncidentId: x.incident, WarRoom: x.room ?? null, Kind: x.kind ?? null, Severity: x.severity ?? null, Segment: x.segment ?? null, Site: x.site ?? null, Title: x.title ?? null, Stage: st.key, StageLabel: st.label, Seq: st.seq, StartedAt: iso(st.startedAt), EndedAt: iso(ended), Minutes: round(minutes, 1), TargetMin: target, OverMin: target == null ? null : round(Math.max(0, minutes - target), 1), Late: target != null && minutes > target, DueAt: iso(due), DueMet: due == null || ended == null ? null : ended <= due, Owner: st.owner?.name ?? null, OwnerKind: st.owner?.kind ?? null, OwnerTitle: st.owner?.title ?? null, Region: x.region ?? null, Event: "completed", Source: source };
}

/** What a handover row says, from a shift handover as server/noc/handover.js keeps it (the full record). */
export function handoverFacts(h) {
  const deadlines = h.deadlines ?? [];
  return {
    id: h.id,
    slot: h.slot,
    outgoing: { label: h.outgoing?.label ?? null, crew: h.outgoing?.crew ?? null, manager: h.outgoing?.manager?.name ?? null },
    incoming: { label: h.incoming?.label ?? null, crew: h.incoming?.crew ?? null, manager: h.incoming?.manager?.name ?? null },
    trigger: h.trigger ?? null,
    narrative: h.ai?.source ?? "rules",
    headline: h.headline ?? null,
    counts: { incidents: h.incidents?.length ?? 0, deadlines: deadlines.length, lateDeadlines: deadlines.filter((d) => d.late).length, risks: h.risks?.length ?? 0, works: h.works?.items?.length ?? 0, conflicts: h.works?.conflicts?.length ?? 0, approvals: h.approvals?.length ?? 0, openTickets: h.kpis?.openTickets ?? 0, p1: h.kpis?.byPriority?.P1 ?? 0, p2: h.kpis?.byPriority?.P2 ?? 0 },
    email: h.delivery?.email?.status ?? null,
    teams: h.delivery?.teams?.status ?? null,
    ack: h.ack ? { by: h.ack.by ?? null, at: h.ack.at ?? null } : null,
  };
}
/** A shift handover (handoverFacts' shape) at one of its events: written, sent, acknowledged. */
export function handoverRow(f, event, at, source = "live") {
  const c = f.counts ?? {};
  const slot = toMs(f.slot?.at);
  const ack = toMs(f.ack?.at);
  return { Timestamp: iso(at), HandoverId: f.id, Event: event, SlotAt: iso(slot), Slot: f.slot?.label ?? null, OutgoingShift: f.outgoing?.label ?? null, OutgoingCrew: f.outgoing?.crew ?? null, OutgoingManager: f.outgoing?.manager ?? null, IncomingShift: f.incoming?.label ?? null, IncomingCrew: f.incoming?.crew ?? null, IncomingManager: f.incoming?.manager ?? null, Trigger: f.trigger ?? null, Narrative: f.narrative ?? "rules", Headline: f.headline ?? null, Incidents: c.incidents ?? 0, Deadlines: c.deadlines ?? 0, LateDeadlines: c.lateDeadlines ?? 0, Risks: c.risks ?? 0, Works: c.works ?? 0, Conflicts: c.conflicts ?? 0, Approvals: c.approvals ?? 0, OpenTickets: c.openTickets ?? 0, P1: c.p1 ?? 0, P2: c.p2 ?? 0, EmailStatus: f.email ?? null, TeamsStatus: f.teams ?? null, AcknowledgedAt: iso(ack), AcknowledgedBy: f.ack?.by ?? null, AckMinutes: ack != null && slot != null ? round((ack - slot) / 60_000, 1) : null, Source: source };
}

/** Whole Doha days of a span: each day's start, its snapshot moment (06:00) and its end, as epoch milliseconds. */
export function daysOf(start, end) {
  return Array.from({ length: Math.max(0, Math.round((end - start) / DAY)) }, (_, i) => {
    const from = start + i * DAY;
    return { i, from, at: from + SNAPSHOT_HOUR * H, to: from + DAY };
  });
}
