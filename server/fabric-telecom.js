// The Telecommunications edition in Microsoft Fabric: QNBN's own KQL database (NetworkOps) beside the hotel's HotelOps.
// The same generator as the app and Dynamics 365 (server/qnbn-data.js) gives 90 days of history with the same IDs; the
// app streams the live rows while the edition is active. Every table has a Source column ("history" or "live") and, as in
// HotelOps, the Net*() timeline functions move the history forward so it always ends yesterday.
import { CLIENTS, DAY, H, PRODUCTS, round, seeded, hash } from "./qnbn-data.js";
import { registerTables, TABLES } from "./fabric-schema.js";
import { COMMERCIAL_TABLES, COMMERCIAL_TIMELINE, commercialHistoryRows } from "./fabric-telecom-commercial.js";
import { NOC_TABLES, NOC_TIMELINE } from "./fabric-telecom-noc.js";

export const TELECOM_TABLES = {
  FibreTelemetry: {
    doc: "The remote fibre test system (RFTS): optical loss on every cable, every 15 minutes in the history and every minute live, with the distance to the worst event and the acoustic (DAS) level",
    time: "Timestamp",
    columns: [["Timestamp", "datetime"], ["Segment", "string"], ["Route", "string"], ["FromSite", "string"], ["ToSite", "string"], ["Tier", "string"], ["LengthKm", "real"], ["LossDb", "real"], ["BaselineDb", "real"], ["DeltaDb", "real"], ["EventKm", "real"], ["DasLevel", "real"], ["State", "string"], ["Region", "string"], ["Source", "string"]],
  },
  NetworkAlarms: {
    doc: "Alarms from the RFTS, the NMS and the central offices' plant: raised and cleared, with the incident they belong to",
    time: "Timestamp",
    columns: [["Timestamp", "datetime"], ["AlarmId", "string"], ["Severity", "string"], ["Type", "string"], ["Site", "string"], ["Segment", "string"], ["Description", "string"], ["State", "string"], ["Incident", "string"], ["TicketId", "string"], ["Region", "string"], ["Source", "string"]],
  },
  TroubleTickets: {
    doc: "Trouble tickets as they change (opened, resolved): priority, client, service, cause, how it was detected, the fault repair time against the SLA, breaches and service credits. Latest state: arg_max(Timestamp, *) by TicketId",
    time: "Timestamp",
    columns: [["Timestamp", "datetime"], ["TicketId", "string"], ["Event", "string"], ["Status", "string"], ["Priority", "string"], ["ClientId", "string"], ["Client", "string"], ["Sector", "string"], ["ServiceId", "string"], ["Services", "int"], ["Product", "string"], ["Cause", "string"], ["DetectedBy", "string"], ["Segment", "string"], ["Region", "string"], ["OpenedAt", "datetime"], ["FrtDueAt", "datetime"], ["RestoredAt", "datetime"], ["FrtHours", "real"], ["FrtTargetHours", "real"], ["SlaProfile", "string"], ["Outage", "bool"], ["Breach", "bool"], ["CreditQar", "real"], ["MrcAffectedQar", "real"], ["Incident", "string"], ["Source", "string"]],
  },
  MajorIncidents: {
    doc: "Major incidents (a cable cut taking many services down at once): duration, services down and rerouted, clients, 5G sites and homes affected, credits, repair cost and the cost recovered from the party at fault",
    time: "Timestamp",
    columns: [["Timestamp", "datetime"], ["IncidentId", "string"], ["Event", "string"], ["Title", "string"], ["Segment", "string"], ["Cause", "string"], ["Permit", "string"], ["OpenedAt", "datetime"], ["RestoredAt", "datetime"], ["DurationH", "real"], ["ServicesDown", "int"], ["ServicesRerouted", "int"], ["Clients", "int"], ["CellSites", "int"], ["Homes", "int"], ["CreditsQar", "real"], ["RepairQar", "real"], ["RecoveryQar", "real"], ["Region", "string"], ["Source", "string"]],
  },
  ServiceOrders: {
    doc: "Service orders through their stages (received, feasibility, quoted, approved, survey, permits, civil works, splicing, OTDR acceptance, handover): supply time against the 10 working days, delays and compensation days. Latest state: arg_max(Timestamp, *) by OrderId",
    time: "Timestamp",
    columns: [["Timestamp", "datetime"], ["OrderId", "string"], ["Event", "string"], ["Stage", "string"], ["Status", "string"], ["ClientId", "string"], ["Client", "string"], ["Sector", "string"], ["Product", "string"], ["OrderedAt", "datetime"], ["CommittedAt", "datetime"], ["RfsAt", "datetime"], ["ReadyForService", "bool"], ["TargetDays", "int"], ["SupplyDays", "int"], ["DelayDays", "int"], ["CompensationDays", "int"], ["OnTime", "bool"], ["MrcQar", "real"], ["NrcQar", "real"], ["QuoteQar", "real"], ["Region", "string"], ["Source", "string"]],
  },
  Services: {
    doc: "The fibre service inventory: every connection with its client, product, status, criticality, SLA profile, monthly and set-up charges, distance and route, and whether it has a diverse route. Latest state: arg_max(Timestamp, *) by ServiceId",
    time: "Timestamp",
    columns: [["Timestamp", "datetime"], ["ServiceId", "string"], ["ClientId", "string"], ["Client", "string"], ["Sector", "string"], ["Product", "string"], ["ProductName", "string"], ["Status", "string"], ["Criticality", "string"], ["SlaProfile", "string"], ["MrcQar", "real"], ["NrcQar", "real"], ["DistanceKm", "real"], ["RouteKm", "real"], ["Protected", "bool"], ["Region", "string"], ["ActivatedOn", "datetime"], ["CeasedOn", "datetime"], ["Source", "string"]],
  },
  Revenue: {
    doc: "Revenue month by month, by client and product: services billed, monthly recurring charges, set-up charges, service credits paid and the net",
    time: "Month",
    columns: [["Month", "datetime"], ["ClientId", "string"], ["Client", "string"], ["Sector", "string"], ["Product", "string"], ["Services", "int"], ["MrcQar", "real"], ["NrcQar", "real"], ["CreditsQar", "real"], ["NetQar", "real"], ["Source", "string"]],
  },
  DigPermits: {
    doc: "Dig permits near QNBN's routes (Ashghal, Kahramaa, developers): where, when, how close to the cable and the risk; the incident a permit's works caused",
    time: "Timestamp",
    columns: [["Timestamp", "datetime"], ["PermitId", "string"], ["Authority", "string"], ["Holder", "string"], ["Project", "string"], ["Segment", "string"], ["Km", "real"], ["Lat", "real"], ["Lon", "real"], ["StartsAt", "datetime"], ["EndsAt", "datetime"], ["DistanceM", "int"], ["Risk", "real"], ["Incident", "string"], ["Source", "string"]],
  },
  FieldJobs: {
    doc: "Field jobs: the crews and contractors behind every repair and every order (dispatched, on site, done), travel and work minutes",
    time: "Timestamp",
    columns: [["Timestamp", "datetime"], ["JobId", "string"], ["Kind", "string"], ["TicketId", "string"], ["OrderId", "string"], ["Incident", "string"], ["Type", "string"], ["Crew", "string"], ["Contractor", "string"], ["Region", "string"], ["Segment", "string"], ["DispatchedAt", "datetime"], ["ArrivedAt", "datetime"], ["CompletedAt", "datetime"], ["TravelMin", "int"], ["WorkMin", "int"], ["Status", "string"], ["Source", "string"]],
  },
};

// QNBN's client-service and commercial records (complaints, billing, agreements, works, access, reviews, claims).
Object.assign(TELECOM_TABLES, COMMERCIAL_TABLES);
// The NOC, planning and executive features (capacity, shared-route risk, client health, revenue assurance, GBI, the war
// room's restoration stages and the shift handovers): their history comes from server/fabric-telecom-noc-history.js.
Object.assign(TELECOM_TABLES, NOC_TABLES);

/** The platform tables NetworkOps shares with HotelOps (the missions, value, decisions and AI usage). */
export const SHARED_TABLES = ["Missions", "MissionEvents", "Conversations", "Messages", "Decisions", "ValueEvents", "AiUsage", "IntegrationEvents"];
/** Every table NetworkOps has: the telecom ones and the shared ones (same definitions as HotelOps). */
export const NETWORK_TABLES = { ...TELECOM_TABLES, ...Object.fromEntries(SHARED_TABLES.map((name) => [name, TABLES[name]])) };
/** Timeline functions: the history moved to end yesterday, then today's live rows. */
export const NETWORK_TIMELINE = { NetTelemetry: "FibreTelemetry", NetAlarms: "NetworkAlarms", NetTickets: "TroubleTickets", NetIncidents: "MajorIncidents", NetOrders: "ServiceOrders", NetServices: "Services", NetRevenue: "Revenue", NetPermits: "DigPermits", NetJobs: "FieldJobs", NetMissions: "Missions", NetMissionEvents: "MissionEvents", NetConversations: "Conversations", NetMessages: "Messages", NetDecisions: "Decisions", NetValue: "ValueEvents", NetAiUsage: "AiUsage", NetIntegration: "IntegrationEvents", ...COMMERCIAL_TIMELINE, ...NOC_TIMELINE };
registerTables(TELECOM_TABLES);
const CLIENT = Object.fromEntries(CLIENTS.map((c) => [c.id, c]));
const iso = (ms) => (typeof ms === "number" && Number.isFinite(ms) ? new Date(ms).toISOString() : null);

// ---------- rows from records (the history and the live stream use the same shapes) ----------
export function ticketRow(t, event, at, source = "live") {
  const c = CLIENT[t.client];
  return { Timestamp: iso(at), TicketId: t.id, Event: event, Status: t.status, Priority: t.priority, ClientId: t.client, Client: c?.name ?? t.client, Sector: c?.sector ?? "", ServiceId: t.service, Services: t.services?.length ?? 1, Product: t.product, Cause: t.causeLabel ?? t.cause, DetectedBy: t.detectedBy, Segment: t.segment, Region: t.region, OpenedAt: iso(t.openedAt), FrtDueAt: iso(t.frtDueAt), RestoredAt: iso(t.restoredAt), FrtHours: t.frtHours, FrtTargetHours: t.frtTargetHours, SlaProfile: t.slaProfile, Outage: Boolean(t.outage), Breach: Boolean(t.breach), CreditQar: t.creditQar ?? 0, MrcAffectedQar: t.mrcAffected ?? null, Incident: t.incident ?? null, Source: source };
}
export function incidentRow(i, event, at, source = "live") {
  return { Timestamp: iso(at), IncidentId: i.id, Event: event, Title: i.title, Segment: i.segment, Cause: i.causeLabel ?? i.cause, Permit: i.permit, OpenedAt: iso(i.openedAt), RestoredAt: iso(i.restoredAt), DurationH: i.durationH, ServicesDown: i.servicesDown, ServicesRerouted: i.servicesRerouted, Clients: i.clients, CellSites: i.cellsAffected, Homes: i.homesAffected, CreditsQar: i.creditsQar ?? 0, RepairQar: i.repairQar ?? null, RecoveryQar: i.recoveryQar ?? null, Region: i.region, Source: source };
}
export function orderRow(o, event, at, source = "live") {
  const c = CLIENT[o.client];
  return { Timestamp: iso(at), OrderId: o.id, Event: event, Stage: o.stage, Status: o.status, ClientId: o.client, Client: c?.name ?? o.client, Sector: c?.sector ?? "", Product: o.product, OrderedAt: iso(o.orderedAt), CommittedAt: iso(o.committedAt), RfsAt: iso(o.rfsAt), ReadyForService: Boolean(o.rfsBuilding), TargetDays: o.targetDays ?? null, SupplyDays: o.supplyDays ?? null, DelayDays: o.delayDays ?? 0, CompensationDays: o.compensationDays ?? 0, OnTime: o.onTime !== false, MrcQar: o.mrc ?? 0, NrcQar: o.nrc ?? 0, QuoteQar: o.quoteQar ?? 0, Region: o.region, Source: source };
}
export function serviceRow(s, at, source = "live") {
  const c = CLIENT[s.client];
  return { Timestamp: iso(at), ServiceId: s.id, ClientId: s.client, Client: c?.name ?? s.client, Sector: c?.sector ?? "", Product: s.product, ProductName: PRODUCTS[s.product]?.name ?? s.product, Status: s.status, Criticality: s.criticality, SlaProfile: s.sla, MrcQar: s.mrc, NrcQar: s.nrc, DistanceKm: s.distanceKm, RouteKm: s.routeKm, Protected: Boolean(s.protection?.length), Region: s.region, ActivatedOn: iso(s.activatedOn), CeasedOn: iso(s.ceasedOn), Source: source };
}
const ALARM_TYPE = { excavation: ["critical", "LOS · fibre break"], civil: ["critical", "LOS · fibre break"], rodent: ["critical", "LOS · fibre break"], splice: ["major", "High loss · splice"], water: ["minor", "Loss rising · closure"], power: ["critical", "Mains failure · on batteries"], odf: ["major", "LOS at the ODF"], planned: ["warning", "Planned works overrun"], customer: ["info", "Client-side alarm (no fault on QNBN)"] };

/** The optical loss model: about 0.22 dB/km of fibre, 0.05 dB per splice closure and 1 dB of connectors. */
export function baselineDb(segment, closures) {
  return round(segment.lengthKm * 0.22 + closures * 0.05 + 1.0, 2);
}

/**
 * Rows for the 90 days before the anchor (times on the anchor's calendar; the Net*() functions move them forward):
 * every table of NetworkOps, keyed by table name. The NOC tables (NOC_TABLES) come back empty here: their history is
 * read through the NOC modules (server/fabric-telecom-noc-history.js nocHistory, async), which the backfill adds.
 */
export function telecomHistoryRows({ data, net, stepMin = 15 }) {
  const out = Object.fromEntries(Object.keys(NETWORK_TABLES).map((name) => [name, []]));
  const SITE = Object.fromEntries(net.sites.map((s) => [s.id, s]));
  const regionOfSeg = new Map(data.services.map((s) => [s.path?.[0], s.region]));
  const svc = Object.fromEntries(data.services.map((s) => [s.id, s]));
  const end = data.end;
  const start = data.start;
  const H_ = "history";

  // Tickets, incidents, orders, services, permits, jobs: events as they happened.
  for (const t of data.tickets) {
    out.TroubleTickets.push(ticketRow({ ...t, status: "open", restoredAt: null, frtHours: null, breach: false, creditQar: 0 }, "opened", t.openedAt, H_));
    if (t.status === "resolved") out.TroubleTickets.push(ticketRow(t, "resolved", t.restoredAt, H_));
  }
  for (const i of data.incidents) {
    out.MajorIncidents.push(incidentRow({ ...i, restoredAt: null, durationH: null, creditsQar: 0 }, "opened", i.openedAt, H_));
    out.MajorIncidents.push(incidentRow(i, "restored", i.restoredAt, H_));
  }
  for (const o of data.orders) {
    for (const st of o.stages ?? []) if (st.at < end) out.ServiceOrders.push(orderRow({ ...o, stage: st.stage, status: st.stage === "Handover" ? "completed" : "open", rfsAt: st.stage === "Handover" ? o.rfsAt : null }, st.stage === "Received" ? "received" : st.stage === "Handover" ? "completed" : "stage", st.at, H_));
    if (o.status === "cancelled") out.ServiceOrders.push(orderRow(o, "cancelled", o.cancelledAt, H_));
  }
  for (const s of data.services) {
    if (s.status === "pending") continue;
    out.Services.push(serviceRow(s.status === "ceased" ? { ...s, status: "active" } : s, Math.max(s.activatedOn ?? start, start - DAY), H_));
    if (s.status === "ceased") out.Services.push(serviceRow(s, s.ceasedOn, H_));
  }
  for (const p of data.permits) out.DigPermits.push({ Timestamp: iso(p.startsAt), PermitId: p.id, Authority: p.authority, Holder: p.holder, Project: p.project, Segment: p.segment, Km: p.km, Lat: p.lat, Lon: p.lon, StartsAt: iso(p.startsAt), EndsAt: iso(p.endsAt), DistanceM: p.distanceM, Risk: p.risk, Incident: p.incident, Source: H_ });
  for (const j of data.jobs) out.FieldJobs.push({ Timestamp: iso(j.dispatchedAt), JobId: j.id, Kind: j.kind, TicketId: j.ticket ?? null, OrderId: j.order ?? null, Incident: j.incident ?? null, Type: j.type, Crew: j.crew, Contractor: j.contractor, Region: j.region, Segment: j.segment, DispatchedAt: iso(j.dispatchedAt), ArrivedAt: iso(j.arrivedAt), CompletedAt: iso(j.completedAt), TravelMin: j.travelMin, WorkMin: j.workMin, Status: j.status, Source: H_ });
  for (const r of data.revenue) {
    const c = CLIENT[r.client];
    out.Revenue.push({ Month: `${r.month}-01T00:00:00Z`, ClientId: r.client, Client: c?.name ?? r.client, Sector: r.sector, Product: r.product, Services: r.services, MrcQar: r.mrc, NrcQar: r.nrc, CreditsQar: r.credits, NetQar: r.net, Source: H_ });
  }

  // Alarms: each fault raised and cleared, plus the plant's day-to-day alarms at the central offices and POPs.
  let alarmSeq = 700000;
  for (const t of data.tickets) {
    if (!["RFTS (automatic)", "NOC alarm"].includes(t.detectedBy) && t.cause !== "odf") continue;
    const [severity, type] = ALARM_TYPE[t.cause] ?? ["major", "Alarm"];
    const site = svc[t.service]?.aEnd ?? null;
    const base = { Severity: severity, Type: type, Site: site, Segment: t.segment, Description: t.title, Incident: t.incident ?? null, TicketId: t.id, Region: t.region, Source: H_ };
    out.NetworkAlarms.push({ Timestamp: iso(t.openedAt - 2 * 60_000), AlarmId: `AL-${++alarmSeq}`, State: "raised", ...base });
    if (t.restoredAt) out.NetworkAlarms.push({ Timestamp: iso(t.restoredAt), AlarmId: `AL-${++alarmSeq}`, State: "cleared", ...base });
  }
  const plantSites = net.sites.filter((s) => ["co", "pop", "landing", "dc"].includes(s.kind));
  const PLANT = [["warning", "Door open (access card)", 30], ["minor", "Temperature high in the equipment room", 12], ["minor", "Fan tray failure", 8], ["warning", "Battery test due", 6], ["major", "Rectifier module fault", 4]];
  for (let day = 0; day < 90; day++) {
    const rand = seeded(hash(`plant:${data.anchor}:${day}`));
    const count = 14 + Math.floor(rand() * 12);
    for (let k = 0; k < count; k++) {
      const site = plantSites[Math.floor(rand() * plantSites.length)];
      const total = PLANT.reduce((sum, p) => sum + p[2], 0);
      let r = rand() * total;
      const [severity, type] = PLANT.find((p) => (r -= p[2]) <= 0) ?? PLANT[0];
      const at = start + day * DAY + rand() * DAY;
      const base = { Severity: severity, Type: type, Site: site.id, Segment: null, Description: `${type} at ${site.name}`, Incident: null, TicketId: null, Region: data.services.find((s) => s.aEnd === site.id)?.region ?? "Doha", Source: H_ };
      out.NetworkAlarms.push({ Timestamp: iso(at), AlarmId: `AL-${++alarmSeq}`, State: "raised", ...base });
      out.NetworkAlarms.push({ Timestamp: iso(at + (10 + rand() * 170) * 60_000), AlarmId: `AL-${++alarmSeq}`, State: "cleared", ...base });
    }
  }

  // RFTS: every cable's loss every `stepMin` minutes; loss creeps up before splice and water faults (what the
  // predictive model learns from), a cut is a break at its OTDR distance, digging nearby lifts the acoustic level.
  const closuresOf = new Map();
  for (const c of net.closures ?? []) closuresOf.set(c.segment, (closuresOf.get(c.segment) ?? 0) + 1);
  const faults = new Map();
  for (const t of data.tickets) {
    if (!t.segment) continue;
    const list = faults.get(t.segment) ?? [];
    list.push(t);
    faults.set(t.segment, list);
  }
  const digs = new Map();
  for (const p of data.permits) {
    const list = digs.get(p.segment) ?? [];
    list.push(p);
    digs.set(p.segment, list);
  }
  const step = stepMin * 60_000;
  for (const seg of net.segments) {
    const base = baselineDb(seg, closuresOf.get(seg.id) ?? 0);
    const rand = seeded(hash(`rfts:${seg.id}:${data.anchor}`));
    const segFaults = faults.get(seg.id) ?? [];
    const segDigs = digs.get(seg.id) ?? [];
    const region = regionOfSeg.get(seg.id) ?? "Doha";
    for (let t = start; t < end; t += step) {
      let delta = (rand() - 0.5) * 0.06;
      let state = "normal";
      let eventKm = null;
      for (const f of segFaults) {
        const restored = f.restoredAt ?? end;
        if (["excavation", "civil", "rodent"].includes(f.cause) && f.outage && t >= f.openedAt && t < restored) {
          state = "break";
          delta = 38 + rand() * 4;
          eventKm = f.otdrKm;
        } else if (["splice", "water"].includes(f.cause)) {
          const lead = (f.cause === "water" ? 72 : 30) * H;
          if (t >= f.openedAt - lead && t < restored) {
            const progress = Math.min(1, (t - (f.openedAt - lead)) / lead);
            const rise = (f.cause === "water" ? 2.6 : 1.8) * progress ** 1.6;
            if (rise > delta) {
              delta = rise + (rand() - 0.5) * 0.08;
              state = rise > 1.2 ? "degraded" : rise > 0.4 ? "drifting" : "normal";
              eventKm = f.otdrKm;
            }
          }
        }
      }
      const digging = segDigs.some((p) => t >= p.startsAt && t < p.endsAt && p.distanceM < 30 && ((t / H) % 24 + 3) % 24 >= 7 && ((t / H) % 24 + 3) % 24 < 16);
      const das = round(digging ? 45 + rand() * 35 : 6 + rand() * 12, 1);
      out.FibreTelemetry.push({ Timestamp: iso(t), Segment: seg.id, Route: seg.name, FromSite: SITE[seg.from]?.name ?? seg.from, ToSite: SITE[seg.to]?.name ?? seg.to, Tier: seg.tier, LengthKm: seg.lengthKm, LossDb: round(base + delta, 2), BaselineDb: base, DeltaDb: round(delta, 2), EventKm: eventKm, DasLevel: das, State: state, Region: region, Source: H_ });
    }
  }

  // The platform's missions and value for the NOC's work: each major incident, each P1/P2 fault and each delivered order.
  const STAFF_RATE = 2.4;
  const mission = (fields) => {
    out.Missions.push({ Source: H_, GuestId: null, GuestTier: null, Status: "completed", ...fields });
    out.ValueEvents.push({ Timestamp: fields.Timestamp, EventId: `VE-${fields.MissionId}`, Category: "Staff time returned", Kind: "staff_time", Label: fields.Title, AmountQar: Math.round(fields.StaffMinutes * STAFF_RATE), MissionId: fields.MissionId, Agent: fields.Lead, GuestId: null, Source: H_ });
  };
  for (const i of data.incidents) {
    mission({ Timestamp: iso(i.restoredAt), MissionId: `WF-H${i.id.slice(-3)}MI`, Type: "custom", Label: "Major incident", Title: i.title, Lead: "operations", Trigger: "signal", StartedAt: iso(i.openedAt), DurationMin: Math.round(i.durationH * 60), Steps: 9 + Math.min(12, i.clients), Calls: 4 + Math.min(8, Math.ceil(i.clients / 3)), Emails: i.clients, Agents: ["operations", "transport", "x_rania", "finance", "concierge", "x_aya"], StaffMinutes: 180 + 25 * i.clients });
    const avoided = Math.max(0, Math.round((i.servicesDown * 400) - (i.creditsQar ?? 0)));
    out.ValueEvents.push({ Timestamp: iso(i.restoredAt), EventId: `VE-${i.id}-SLA`, Category: "Service credits avoided", Kind: "sla", Label: `Restored inside the SLA: ${i.title}`, AmountQar: avoided, MissionId: `WF-H${i.id.slice(-3)}MI`, Agent: "operations", GuestId: null, Source: H_ });
    if (i.recoveryQar) out.ValueEvents.push({ Timestamp: iso(i.rfoSentAt), EventId: `VE-${i.id}-REC`, Category: "Cost recovered", Kind: "recovery", Label: `Claim against ${i.contractor ?? "the contractor"} (${i.permit})`, AmountQar: i.recoveryQar, MissionId: `WF-H${i.id.slice(-3)}MI`, Agent: "finance", GuestId: null, Source: H_ });
  }
  for (const t of data.tickets.filter((x) => !x.incident && ["P1", "P2"].includes(x.priority) && x.status === "resolved")) {
    mission({ Timestamp: iso(t.restoredAt), MissionId: `WF-H${t.id.slice(-5)}`, Type: "custom", Label: "Fault restoration", Title: `${CLIENT[t.client]?.short}: ${t.title}`, Lead: "operations", Trigger: t.detectedBy.startsWith("RFTS") ? "signal" : "request", StartedAt: iso(t.openedAt), DurationMin: Math.round((t.restoredAt - t.openedAt) / 60_000), Steps: 5, Calls: 2, Emails: 1, Agents: ["operations", "transport", "concierge"], StaffMinutes: 45 });
  }
  for (const o of data.orders.filter((x) => x.status === "completed")) {
    mission({ Timestamp: iso(o.rfsAt), MissionId: `WF-H${o.id.slice(-4)}SO`, Type: "custom", Label: "Service delivery", Title: o.title, Lead: "frontoffice", Trigger: "request", StartedAt: iso(o.orderedAt), DurationMin: Math.round((o.supplyDays ?? 8) * 9 * 60), Steps: (o.stages?.length ?? 8) + 2, Calls: o.rfsBuilding ? 2 : 4, Emails: 4, Agents: o.rfsBuilding ? ["frontoffice", "transport", "finance"] : ["frontoffice", "x_basel", "transport", "finance"], StaffMinutes: o.rfsBuilding ? 70 : 140 });
  }
  // The client-service and commercial records (when the data carries them: server/qnbn-commercial.js).
  if (data.complaints) for (const [name, rows] of Object.entries(commercialHistoryRows(data))) out[name].push(...rows);
  return out;
}
