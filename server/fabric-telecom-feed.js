// The Telecommunications edition's live stream to Microsoft Fabric (NetworkOps): the remote fibre test system's reading
// of every cable each minute (from the network twin's sensors), the alarms the twin raises and clears, and every trouble
// ticket, major incident, service order and service as it changes (from server/qnbn.js), and the NOC features' rows
// (server/fabric-telecom-noc-feed.js). Rows go out only while the app reads QNBN's database, i.e. while the
// Telecommunications edition is active.
import { config } from "./config.js";
import { fabric } from "./fabric.js";
import { baselineDb, incidentRow, orderRow, serviceRow, ticketRow } from "./fabric-telecom.js";
import { NETWORK, networkTwin } from "./network-twin.js";
import { qnbn } from "./qnbn.js";
import { accessRow, claimRow, complaintRow, disputeRow, invoiceRow, paymentRow, workRow } from "./fabric-telecom-commercial.js";
import { startNocFeed } from "./fabric-telecom-noc-feed.js";
import { msDeep } from "./qnbn-commercial.js";

const EVERY_MS = 60_000;
const STATE = { cut: "break", degraded: "degraded", at_risk: "normal", ok: "normal" };
const CLOSURES = new Map();
for (const c of NETWORK.closures) CLOSURES.set(c.segment, (CLOSURES.get(c.segment) ?? 0) + 1);
const SITE = Object.fromEntries(NETWORK.sites.map((s) => [s.id, s]));
const REGION = new Map();

/** Whether the app streams to QNBN's database right now. */
export const telecomStreaming = () => Boolean(fabric.enabled && config.fabric.databases.telecom && fabric.database === config.fabric.databases.telecom);

function readings() {
  const now = new Date().toISOString();
  const { sensors } = networkTwin.live();
  const segments = networkTwin.view().segments;
  if (!REGION.size) for (const s of qnbn.services({ limit: 5000 }).items) if (s.path?.[0] && !REGION.has(s.path[0])) REGION.set(s.path[0], s.region);
  return segments.map((s) => {
    const seg = NETWORK.segments.find((x) => x.id === s.id);
    const base = baselineDb(seg, CLOSURES.get(s.id) ?? 0);
    const v = sensors[s.id] ?? {};
    const cut = s.status === "cut";
    const loss = cut ? base + 40 : seg.lengthKm * (v.lossDbPerKm ?? 0.22) + (CLOSURES.get(s.id) ?? 0) * 0.05 + 1.0;
    return { Timestamp: now, Segment: s.id, Route: s.name, FromSite: SITE[s.from]?.name ?? s.from, ToSite: SITE[s.to]?.name ?? s.to, Tier: s.tier, LengthKm: seg.lengthKm, LossDb: Math.round(loss * 100) / 100, BaselineDb: base, DeltaDb: Math.round((loss - base) * 100) / 100, EventKm: s.faultKm ?? null, DasLevel: v.das ?? null, State: STATE[s.status] ?? "normal", Region: REGION.get(s.id) ?? "Doha" };
  });
}

let started = false;
/** Streams QNBN's live rows while the Telecommunications edition is active. */
export function startTelecomFeed() {
  if (started || !fabric.enabled) return;
  started = true;
  setInterval(() => {
    if (telecomStreaming()) fabric.write("FibreTelemetry", readings());
  }, EVERY_MS).unref();
  networkTwin.on("incident", ({ type, incident }) => {
    if (!telecomStreaming() || !incident || !["opened", "resolved"].includes(type)) return;
    const severity = { cut: "critical", power: "critical", dig: "major", degrade: "major", water: "minor" }[incident.kind] ?? "major";
    fabric.write("NetworkAlarms", { Timestamp: new Date().toISOString(), AlarmId: `AL-${incident.id}-${type === "opened" ? "R" : "C"}`, Severity: severity, Type: incident.label ?? incident.kind, Site: SITE[incident.target] ? incident.target : null, Segment: SITE[incident.target] ? null : incident.target, Description: String(incident.alarm ?? incident.title ?? "").slice(0, 400), State: type === "opened" ? "raised" : "cleared", Incident: incident.id, TicketId: null, Region: "Doha" });
  });
  const at = (iso) => (iso ? Date.parse(iso) : Date.now());
  qnbn.on("ticket", ({ type, ticket }) => telecomStreaming() && fabric.write("TroubleTickets", ticketRow({ ...ticket, openedAt: at(ticket.openedAt), frtDueAt: ticket.frtDueAt ? at(ticket.frtDueAt) : null, restoredAt: ticket.restoredAt ? at(ticket.restoredAt) : null }, type, Date.now())));
  qnbn.on("incident", ({ type, incident }) => telecomStreaming() && fabric.write("MajorIncidents", incidentRow({ ...incident, openedAt: at(incident.openedAt), restoredAt: incident.restoredAt ? at(incident.restoredAt) : null }, type === "resolved" ? "restored" : type, Date.now())));
  qnbn.on("order", ({ type, order }) => {
    if (!telecomStreaming()) return;
    const o = { ...order, orderedAt: at(order.orderedAt), committedAt: at(order.committedAt), rfsAt: order.rfsAt ? at(order.rfsAt) : null };
    fabric.write("ServiceOrders", orderRow(o, type === "opened" ? "received" : type === "completed" ? "completed" : "stage", Date.now()));
    if (type === "completed" && order.service) {
      const s = qnbn.service(order.service);
      if (s) fabric.write("Services", serviceRow({ ...s, activatedOn: at(s.activatedOn), ceasedOn: null }, Date.now()));
    }
  });
  // The client-service and commercial records as they move: complaints, billing, works, central office visits, claims.
  const live = (write) => (payload) => {
    if (!telecomStreaming()) return;
    try {
      write(payload);
    } catch (error) {
      console.warn("[fabric] QNBN record row skipped:", error.message);
    }
  };
  qnbn.on("complaint", live(({ type, complaint }) => fabric.write("Complaints", complaintRow(msDeep(complaint), type, Date.now()))));
  qnbn.on("dispute", live(({ type, dispute }) => fabric.write("BillingDisputes", disputeRow(msDeep(dispute), type, Date.now()))));
  qnbn.on("invoice", live(({ type, invoice, period }) => {
    const now = Date.now();
    if (type === "run") {
      const rows = qnbn.invoices({ period, limit: 300 }).items.map((i) => invoiceRow(msDeep(qnbn.invoice(i.id)), "issued", now));
      if (rows.length) fabric.write("Invoices", rows);
      return;
    }
    const full = msDeep(qnbn.invoice(invoice.id));
    fabric.write("Invoices", invoiceRow(full, type, now));
    const fresh = (full.payments ?? []).filter((p) => p.at > now - 70_000 && p.at <= now);
    if (fresh.length) fabric.write("Payments", fresh.map((p) => paymentRow(p, full)));
  }));
  qnbn.on("work", live(({ type, work }) => fabric.write("PlannedWorks", workRow(msDeep(work), type, Date.now()))));
  qnbn.on("access", live(({ type, access }) => fabric.write("AccessRequests", accessRow(msDeep(access), type, Date.now()))));
  qnbn.on("claim", live(({ type, claim }) => fabric.write("DamageClaims", claimRow(msDeep(claim), type, Date.now()))));
  // The NOC, planning and executive features (server/noc/*): a snapshot of capacity, shared-route risk, client health,
  // GBI and revenue assurance once a day, and the war rooms' stages, the shift handovers and the findings as they move.
  startNocFeed({ write: (table, rows) => fabric.write(table, rows), streaming: telecomStreaming });
}
