// The agents' work as operations in the hotel's CRM, Dynamics 365 Customer Service (the system of record): every mission
// is a case routed to the department that owns it, hand-offs to people are tasks, decisions and approvals are notes on
// the case, booking changes land on the guest's GuestBooking row, every call and email is logged on the case, and the case
// is resolved with what was done and the value created. This module only plans them from the mission (pure and quick:
// it runs on every save); server/dynamics.js writes them and records each record's number and link (w.crm.records).
import { config } from "./config.js";
import { hhmm, hotelClock, parseTime } from "./clock.js";
import { crm, fullName, hotelToday } from "./crm.js";
import { mailer } from "./mailer.js";
import { whatsapp } from "./whatsapp.js";
import { AGENTS, CONTACTS } from "./personas.js";
import { missionValue, RATES } from "./mission-value.js";
import { agentAccess } from "./agent-access.js";

export const SYSTEM = "Dynamics 365 Customer Service";

/** The hotel's departments: each has a queue in Customer Service (scripts/d365-setup.js creates them). */
export const DEPARTMENTS = {
  engineering: { name: "Engineering", queue: "Al Thuraya Engineering", description: "Room faults, repairs and predictive maintenance routed to the engineers on duty." },
  housekeeping: { name: "Housekeeping", queue: "Al Thuraya Housekeeping", description: "Amenities, laundry, room turns and in-room requests." },
  frontoffice: { name: "Front Office", queue: "Al Thuraya Front Office", description: "Arrivals, departures, late check-outs, no-shows, valet and the bell desk." },
  concierge: { name: "Concierge", queue: "Al Thuraya Concierge", description: "Dining, spa, celebrations and guest experiences." },
  transport: { name: "Transport", queue: "Al Thuraya Transport", description: "Airport transfers, limousines and local rides with partners." },
  finance: { name: "Finance", queue: "Al Thuraya Finance", description: "Purchase orders, approvals, folios and billing questions." },
  it: { name: "IT", queue: "Al Thuraya IT Service Desk", description: "Guest Wi-Fi, devices and network incidents." },
  hr: { name: "HR & Rostering", queue: "Al Thuraya HR & Rostering", description: "Shift cover, rosters and staffing gaps." },
};

/** Case categories: subjects under one root in Customer Service. */
export const SUBJECT_ROOT = "Al Thuraya hotel operations";
export const CATEGORIES = {
  maintenance: "Room maintenance",
  it_incident: "Guest Wi-Fi & IT",
  airport_transfer: "Airport transfer",
  late_checkout: "Late check-out",
  late_arrival: "Late arrival & no-show",
  guest_request: "Guest request",
  facility_maintenance: "Predictive maintenance",
  staff_cover: "Shift cover",
  waitlist_offer: "Waitlist resale",
  custom: "Designed process",
  frontier_medical: "Guest medical assistance",
  frontier_group: "Group travel disruption",
  frontier_occasion: "Special occasion",
};

export const PRIORITY = { 1: "High", 2: "Normal", 3: "Low" };
// The case's lookup to the guest's GuestBooking row (navigation property = the lookup's schema name; scripts/d365-setup.js).
export const CASE_BOOKING = "thur_GuestBooking";
const PROBLEMS = new Set(["maintenance", "it_incident", "facility_maintenance"]);
const FINAL = new Set(["completed", "rejected", "cancelled"]);
const AGENT_DEPARTMENT = { concierge: "concierge", frontoffice: "frontoffice", operations: "engineering", transport: "transport", finance: "finance", it: "it", hr: "hr" };
const REQUEST_DEPARTMENT = { valet_parking: "frontoffice", luggage: "frontoffice", wake_up_call: "frontoffice", celebration: "concierge", housekeeping: "housekeeping", laundry: "housekeeping", in_room_dining: "concierge", transport: "transport" };
const WORDS = [
  [/engineer|maint|repair|hvac|plumb|electric/i, "engineering"],
  [/housekeep|laundry|amenit|room attendant|minibar|turndown/i, "housekeeping"],
  [/transport|limousine|chauffeur|driver|airport|taxi/i, "transport"],
  [/financ|billing|account|revenue|payment|invoice/i, "finance"],
  [/\bit\b|network|wi-?fi|technolog|device/i, "it"],
  [/\bhr\b|human|roster|people|staffing/i, "hr"],
  [/concierge|dining|restaurant|spa\b|celebrat|food|beverage/i, "concierge"],
  [/front|reception|valet|parking|bell|luggage|guest relation|reservation/i, "frontoffice"],
];

const byWords = (text) => (text ? (WORDS.find(([pattern]) => pattern.test(text))?.[1] ?? null) : null);
const agentName = (key) => AGENTS[key]?.name ?? "The team";
const qar = (n) => `QAR ${Math.round(n).toLocaleString("en-US")}`;
const person = (key, fallbackName = null) => {
  const c = CONTACTS[key];
  return c ? { key, name: c.name, role: c.role ?? null } : fallbackName ? { key: null, name: fallbackName, role: null } : null;
};
const stepDone = (w, key) => w.steps?.some((s) => s.key === key && s.status === "done");

/** The department whose queue owns a mission's case. */
export function departmentOf(w) {
  switch (w.type) {
    case "maintenance":
      return "engineering";
    case "it_incident":
      return "it";
    case "airport_transfer":
      return "transport";
    case "late_checkout":
    case "late_arrival":
    case "waitlist_offer":
    case "frontier_medical":
    case "frontier_group":
      return "frontoffice";
    case "frontier_occasion":
      return "concierge";
    case "staff_cover":
      return "hr";
    case "facility_maintenance":
      return w.lead === "it" ? "it" : "engineering";
    case "guest_request":
      return byWords(w.data?.ticket?.department) ?? REQUEST_DEPARTMENT[w.data?.request?.category] ?? AGENT_DEPARTMENT[w.lead] ?? "frontoffice";
    default:
      return AGENT_DEPARTMENT[w.lead] ?? byWords(AGENTS[w.lead]?.department) ?? "concierge";
  }
}

/** Priority code (1 High, 2 Normal, 3 Low) from the mission's work order, ticket or incident. */
export function priorityOf(w) {
  if (w.type === "frontier_medical") return 1;
  const value = String(w.data?.workOrder?.priority ?? w.data?.ticket?.priority ?? w.data?.incident?.priority ?? w.data?.issue?.urgency ?? w.data?.request?.urgency ?? "").toLowerCase();
  if (/^p1|urgent|critical|high/.test(value)) return 1;
  if (/^p3|low/.test(value)) return 3;
  return 2;
}

/** When the hotel-clock time HH:MM falls next (today, or tomorrow when it is well past), as an ISO instant in Doha time. */
export function dueAt(time) {
  const minutes = parseTime(time);
  if (minutes == null) return null;
  const today = hotelToday();
  const day = minutes < hotelClock.minutes() - 6 * 60 ? new Date(Date.parse(`${today}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10) : today;
  return new Date(`${day}T${hhmm(minutes)}:00+03:00`).toISOString();
}

// Whether Customer Service can hold the missions' cases: server/dynamics.js says no for an environment without the hotel
// edition's tables (QNBN's alone), where missions are not written as cases.
let casesHere = () => true;
export function missionCasesIn(check) {
  casesHere = check;
}

/** Whether the mission is written to Dynamics 365: "live", "off" (not connected), "excluded" (by the hotel's settings), "none" (not a case: a rate change) or "blocked" (its lead agent may not write to the CRM). */
export function crmMode(w) {
  if (w.type === "rate_change") return "none";
  if (w.lead && agentAccess.decide(w.lead, "crm.write").mode === "deny") return "blocked";
  if (!config.dynamics.service || !casesHere()) return "off";
  const { skipGuests, onlyGuests } = config.dynamics;
  if (w.guestId && skipGuests.has(w.guestId)) return "excluded";
  if (onlyGuests.size && !(w.guestId && onlyGuests.has(w.guestId))) return "excluded";
  return "live";
}

/** What the agents' work was worth, in words for the case resolution: "QAR 150 recovered · 15 min of staff time returned". */
export function valueText(w) {
  const items = missionValue(w);
  const verb = { revenue: ["airport_transfer", "frontier_group", "frontier_occasion"].includes(w.type) ? "earned" : "recovered", protected: "protected", avoided: "avoided", energy: "saved a day" };
  const money = items.filter((i) => verb[i.category] && i.amount > 0).map((i) => `${qar(i.amount)} ${verb[i.category]}`);
  const staff = items.filter((i) => i.category === "staff").reduce((sum, i) => sum + i.amount, 0);
  const minutes = Math.round((staff / RATES.staffRatePerHour) * 60);
  return [...money, minutes ? `${minutes} min of staff time returned` : null].filter(Boolean).join(" · ") || null;
}

// ---- the business operations of each mission type (keys are stable: a record is written once per key) ----

function maintenance(w, add) {
  const { workOrder: wo, dispatch: d, issue, room, guestUpdate } = w.data;
  if (wo) add({ key: "note:work_order", kind: "note", step: "work_order", actor: "operations", subject: `Work order ${wo.number} raised · ${wo.priority}`, title: `Work order ${wo.number} logged on the case`, detail: `${wo.priority} · ${wo.slaMinutes}-min SLA · ${wo.trade} · ${wo.asset}`, text: `Raised by ${wo.raisedBy} at ${wo.raisedClock}: ${wo.priority}, ${wo.slaMinutes}-minute SLA, ${wo.trade}. Asset ${wo.asset}, last serviced ${wo.lastServiceDays} days ago. Room ${room} (occupied, ${wo.guestTier} guest).` });
  if (d?.accepted) {
    const who = person("duty_engineer", d.engineer);
    add({ key: "task:dispatch", kind: "task", step: "dispatch_call", actor: "operations", person: who, department: "engineering", dueClock: d.arriveBy, subject: `Attend room ${room}: ${issue.label.toLowerCase()} fault${wo ? ` (${wo.number})` : ""}`, text: `${issue.description}\nAccepted by ${d.engineer} on the phone with ${agentName("operations")} (AI) at ${d.clock}: on site in about ${d.etaMinutes} min, by ${d.arriveBy}.${d.notes ? `\nEngineer's notes: ${d.notes}` : ""}` });
  }
  if (guestUpdate) add({ key: "note:guest", kind: "note", step: "guest_call", actor: "concierge", subject: "Guest informed of the engineer's arrival", title: "Guest update noted on the case", detail: guestUpdate.notes ?? `Engineer arriving by ${d?.arriveBy ?? "the agreed time"}`, text: `${agentName("concierge")} (AI) called ${w.guestName} back: engineer ${d?.engineer ?? ""} arriving by ${d?.arriveBy ?? "the agreed time"}.${guestUpdate.notes ? ` Guest: ${guestUpdate.notes}` : ""}` });
  if (stepDone(w, "booking")) add({ key: "booking", kind: "booking", step: "booking", actor: "operations", what: `maintenance request logged${wo ? ` (${wo.number})` : ""}` });
}

function itIncident(w, add) {
  const { incident: inc, escalation: esc, room } = w.data;
  if (inc) add({ key: "note:incident", kind: "note", step: "diagnostics", actor: "it", subject: `Incident ${inc.number} opened · ${inc.severity}`, title: `Incident ${inc.number} logged on the case`, detail: `${inc.diagnostics.accessPoint} · ${inc.diagnostics.packetLoss}% packet loss · ${inc.diagnostics.latencyMs} ms`, text: `${inc.openedBy} opened ${inc.number} (${inc.severity}, ${inc.category}) at ${inc.openedClock}. Access point ${inc.diagnostics.accessPoint} on ${inc.diagnostics.band} channel ${inc.diagnostics.channel}: ${inc.diagnostics.packetLoss}% packet loss, ${inc.diagnostics.latencyMs} ms, ${inc.diagnostics.clients} clients.` });
  if (inc?.remediation) add({ key: "note:remediation", kind: "note", step: "remediation", actor: "it", subject: "Automated fixes applied", title: "Automated fixes noted on the case", detail: `Packet loss ${inc.diagnostics.packetLoss}% → ${inc.remediation.after.packetLoss}% · premium pass ${inc.remediation.voucher}`, text: inc.remediation.actions.join("\n") });
  if (esc?.accepted) add({ key: "task:escalation", kind: "task", step: "escalation_call", actor: "it", person: person("it_oncall", esc.engineer), department: "it", dueClock: esc.etaMinutes ? hhmm(parseTime(esc.clock) + esc.etaMinutes) : null, subject: `Fix the Wi-Fi coverage for room ${room} (${inc?.number ?? "incident"})`, text: `Escalated by ${agentName("it")} (AI) at ${esc.clock}.${esc.plan ? ` Plan: ${esc.plan}` : ""}` });
  if (stepDone(w, "booking")) add({ key: "booking", kind: "booking", step: "booking", actor: "it", what: `Wi-Fi incident ${inc?.number ?? ""} logged · premium pass issued`.replace("  ", " ") });
}

function airportTransfer(w, add) {
  const { vendorCall: v, po, request: r } = w.data;
  if (v?.accepted) add({ key: "note:partner", kind: "note", step: "vendor_call", actor: "transport", subject: `Partner booking confirmed${v.reference ? ` · ${v.reference}` : ""}`, title: "Partner booking noted on the case", detail: [v.vehicle, v.price && qar(v.price), v.reference && `ref ${v.reference}`].filter(Boolean).join(" · "), text: `${agentName("transport")} (AI) booked ${v.vehicle} for ${r.dateLabel} ${r.time} at ${qar(v.price)}${v.reference ? `, partner reference ${v.reference}` : ""}${v.chauffeur ? `, chauffeur ${v.chauffeur}` : ""}.` });
  if (po) add({ key: "note:po", kind: "note", step: "po_draft", actor: "finance", subject: `Purchase order ${po.number} drafted · ${qar(po.total)}`, title: `Purchase order ${po.number} noted on the case`, detail: `${qar(po.total)} · ${po.checks?.filter((c) => c.ok).length ?? 0}/${po.checks?.length ?? 0} checks passed`, text: `${po.draftedBy}: ${po.lines.map((l) => `${l.quantity} × ${l.description} at ${qar(l.unitPrice)}`).join("; ")}. ${po.justification ?? ""}${po.riskFlags?.length ? `\nRisk flags: ${po.riskFlags.join("; ")}` : ""}` });
  const waited = po && (w.status === "awaiting_approval" || (po.approval && po.approval.via !== "policy"));
  if (waited) add({ key: "task:approval", kind: "task", step: "approval", actor: "finance", person: person("finance_manager"), department: "finance", dueClock: hhmm(hotelClock.minutes() + 60), complete: Boolean(po.approval), subject: `Approve purchase order ${po.number} (${qar(po.total)})`, text: `${agentName("finance")} (AI) asks for approval of ${po.number} to ${po.vendor?.name ?? po.vendor} for ${w.guestName}'s transfer.` });
  if (po?.approval) add({ key: "note:approval", kind: "note", step: "approval", actor: "finance", subject: `${po.number} ${po.approval.rejected ? "rejected" : "approved"} by ${po.approval.by}`, title: `${po.approval.rejected ? "Rejection" : "Approval"} noted on the case`, detail: [po.approval.via === "phone" ? "on the phone" : po.approval.via === "email" ? "by email" : po.approval.via === "teams" ? "in Microsoft Teams" : po.approval.via === "policy" ? "by policy" : "in the app", po.approval.comment && `“${po.approval.comment}”`].filter(Boolean).join(" · "), text: `${po.number} (${qar(po.total)}) ${po.approval.rejected ? "rejected" : "approved"} by ${po.approval.by}${po.approval.comment ? `: “${po.approval.comment}”` : ""}.` });
  if (stepDone(w, "booking")) add({ key: "booking", kind: "booking", step: "booking", actor: "transport", what: `airport transfer ${r.time} confirmed · ${v?.vehicle ?? "car"}${po ? ` · ${po.number}` : ""}` });
}

function lateCheckout(w, add) {
  const { plan, room, roomType, soldOut, transferId } = w.data;
  if (plan) add({ key: "note:plan", kind: "note", step: "guest_call", actor: "concierge", subject: `Check-out plan agreed: leaves at ${plan.leave}`, title: "Check-out plan noted on the case", detail: [plan.fee ? `${qar(plan.fee)} · ${plan.basis}` : plan.basis, plan.luggageStorage && "luggage storage", plan.airportCar && `airport car ${plan.airportCar}`].filter(Boolean).join(" · "), text: `${agentName("concierge")} (AI) agreed with ${w.guestName} at ${plan.clock}: leaves room ${room} at ${plan.leave}; ${plan.fee ? `${qar(plan.fee)} (${plan.basis})` : `no charge (${plan.basis})`}.${plan.notes ? ` Guest: ${plan.notes}` : ""}` });
  if (plan && stepDone(w, "housekeeping")) {
    const turn = hhmm(parseTime(plan.leave) + 15);
    add({ key: "task:housekeeping", kind: "task", step: "housekeeping", actor: "operations", person: person("housekeeping_supervisor"), department: "housekeeping", dueClock: turn, subject: `Turn room ${room} from ${turn} (late check-out)`, text: `${w.guestName} leaves room ${room} at ${plan.leave}.${soldOut ? ` ${roomType}s are sold out tonight: tonight's arrival is re-assigned.` : ""}` });
  }
  if (transferId) add({ key: "note:transfer", kind: "note", step: "transfer", actor: "transport", subject: `Airport car at ${plan?.airportCar} handed to Transport`, title: "Hand-off to Transport noted on the case", detail: `Mission ${transferId}`, text: `${agentName("transport")} (AI) books the airport car (${plan?.airportCar}) in mission ${transferId}, which has its own case.` });
  if (stepDone(w, "booking") && plan) add({ key: "booking", kind: "booking", step: "booking", actor: "concierge", what: `late check-out ${plan.leave}${(w.data.charged ?? plan.fee) ? `, fee ${qar(w.data.charged ?? plan.fee)} posted` : ", complimentary"}` });
}

function lateArrival(w, add) {
  const { outcome: o, noShow, pickup, meetup, waiting, welcome } = w.data;
  if (o?.status) add({ key: "note:outcome", kind: "note", step: "guest_call", actor: "frontoffice", subject: o.status === "not_coming" ? "Guest is not coming today" : `Guest arriving late: ${o.newEta ?? "later"}`, title: "Guest's answer noted on the case", detail: o.status === "not_coming" ? (o.reason ?? "Not arriving today") : `New arrival ${o.newEta ?? "later"}${o.reason ? ` · ${o.reason}` : ""}`, text: `${agentName("frontoffice")} (AI) reached ${w.guestName} at ${o.clock}: ${o.status === "not_coming" ? `not coming today${o.reason ? ` (${o.reason})` : ""}` : `arriving at about ${o.newEta}${o.reason ? ` (${o.reason})` : ""}`}.${o.notes ? ` ${o.notes}` : ""}` });
  if (noShow) add({ key: "note:no_show", kind: "note", step: "no_show_charge", actor: "finance", subject: noShow.waived ? "No-show charge waived" : `No-show charge ${qar(noShow.fee)} posted`, title: noShow.waived ? "Waiver noted on the case" : "No-show charge noted on the case", detail: noShow.waived ? "Platinum once-a-year benefit" : `${qar(noShow.fee)} under the guarantee policy`, text: noShow.waived ? "Charge waived: Platinum once-a-year benefit." : `${qar(noShow.fee)} first-night charge posted under the guarantee policy.` });
  if (pickup?.accepted && !pickup.live) add({ key: "note:pickup", kind: "note", step: "pickup", actor: "transport", subject: `Airport pickup moved ${pickup.from} → ${pickup.to}`, title: "Pickup change noted on the case", detail: pickup.vendorReference ? `ref ${pickup.vendorReference}` : "With the limousine partner", text: `${agentName("transport")} (AI) moved the pickup from ${pickup.from} to ${pickup.to}${pickup.vendorReference ? ` (${pickup.vendorReference})` : ""}.` });
  if (meetup) add({ key: "note:meetup", kind: "note", step: "pickup", actor: "frontoffice", subject: `Chauffeur meets the guest at ${meetup.meetAt}`, title: "Meeting point noted on the case", detail: `${meetup.chauffeur} · ${meetup.point} · ${meetup.meetAt}`, text: `Agreed live on a three-way call: ${meetup.chauffeur} meets ${w.guestName} at ${meetup.point} at ${meetup.meetAt}.` });
  if (waiting) add({ key: "note:waiting", kind: "note", step: "waiting_time", actor: "finance", subject: waiting.supplement ? `Waiting supplement ${qar(waiting.supplement)}` : "No waiting supplement due", title: "Waiting time noted on the case", detail: `${waiting.minutes} min waited · ${waiting.freeMinutes} free`, text: `The chauffeur waited ${waiting.minutes} minutes (${waiting.freeMinutes} free): supplement ${qar(waiting.supplement ?? 0)}, absorbed by the hotel.` });
  if (welcome) add({ key: "task:welcome", kind: "task", step: "welcome", actor: "operations", person: person("housekeeping_supervisor"), department: "housekeeping", dueClock: welcome.readyBy, subject: `Welcome amenity for ${w.guestName} by ${welcome.readyBy}`, text: `${welcome.amenity}. ${welcome.checkIn}.` });
  if (noShow && stepDone(w, "release")) add({ key: "booking", kind: "booking", step: "release", actor: "frontoffice", what: `marked No-show · ${noShow.nights} room-night${noShow.nights === 1 ? "" : "s"} released${noShow.fee && !noShow.waived ? ` · ${qar(noShow.fee)} charged` : ""}` });
  else if (o?.status === "arriving_late" && stepDone(w, "booking")) add({ key: "booking", kind: "booking", step: "booking", actor: "frontoffice", what: `late arrival ${o.newEta ?? ""}: room held`.replace("  ", " ") });
}

function guestRequest(w, add) {
  const { ticket: t, assignment: a, guestUpdate } = w.data;
  if (t) {
    const dept = departmentOf(w);
    add({ key: `route:${dept}`, kind: "route", step: "triage", actor: w.lead, department: dept, subject: `Service request ${t.number} assigned to ${DEPARTMENTS[dept].name}`, title: `Service request ${t.number} assigned to ${DEPARTMENTS[dept].name}`, detail: `${t.priority} · due ${t.dueClock} · ${t.service}`, text: `${t.raisedBy} raised ${t.number}: ${t.service} (${t.priority}, target ${t.slaMinutes} min, by ${t.dueClock}). Routed by ${t.routedBy}: ${t.reason}.` });
  }
  if (a?.accepted) add({ key: "task:assignment", kind: "task", step: w.calls?.find((c) => c.id === a.callId)?.step ?? "assign_call", actor: a.agent ?? w.lead, person: { key: a.contact, name: a.name, role: a.role }, department: departmentOf(w), dueClock: a.readyBy, subject: `${t?.service ?? "Guest request"} for ${w.guestName}${w.data.room ? ` (room ${w.data.room})` : ""}${t ? ` · ${t.number}` : ""}`, text: `${w.data.request.details}\nAccepted by ${a.name} at ${a.clock}: ready by ${a.readyBy}.${a.notes ? `\nNotes: ${a.notes}` : ""}` });
  if (guestUpdate) add({ key: "note:guest", kind: "note", step: "guest_call", actor: "concierge", subject: "Guest informed", title: "Guest update noted on the case", detail: guestUpdate.notes ?? (a ? `${a.name} · ready by ${a.readyBy}` : null), text: `${agentName("concierge")} (AI) confirmed it with ${w.guestName}${a ? `: ${a.name}, ready by ${a.readyBy}` : ""}.${guestUpdate.notes ? ` Guest: ${guestUpdate.notes}` : ""}` });
  if (stepDone(w, "booking")) add({ key: "booking", kind: "booking", step: "booking", actor: w.lead, what: `request ${t?.number ?? ""} logged`.replace("  ", " ") });
}

function staffCover(w, add) {
  const { shift: s, candidates, filledBy, offers } = w.data;
  if (candidates?.length) add({ key: "note:shortlist", kind: "note", step: "shortlist", actor: "hr", subject: `${candidates.filter((c) => c.eligible).length} standby staff shortlisted`, title: "Shortlist noted on the case", detail: candidates.map((c) => `${c.name} ${c.eligible ? "✓" : "✗"}`).join(" · "), text: candidates.map((c) => `${c.name}: ${c.eligible ? "eligible" : "not eligible"} (${c.why})`).join("\n") });
  if (filledBy) add({ key: "task:shift", kind: "task", step: "roster", actor: "hr", person: person(filledBy.contact, filledBy.name), department: "hr", dueClock: null, due: new Date(`${s.date}T${s.start}:00+03:00`).toISOString(), subject: `${s.role} shift ${s.dateLabel} ${s.start}-${s.end} (${s.rate})`, text: `${filledBy.name} accepted the extra shift on the phone with ${agentName("hr")} (AI). Calls made: ${(offers ?? []).map((o) => `${o.name}: ${o.accepted ? "accepted" : "declined"}`).join(", ")}.` });
}

function waitlistOffer(w, add) {
  const { entry, offer, response, booking } = w.data;
  if (offer) add({ key: "note:offer", kind: "note", step: "pricing", actor: "finance", subject: `Offer priced: ${qar(offer.rate)} a night`, title: "Offer noted on the case", detail: `${qar(offer.total)} · ${offer.withinBudget ? "within" : "above"} the budget`, text: `${entry.roomType}, ${offer.nights} night(s) at ${qar(offer.rate)} (${offer.ratePlan}): ${qar(offer.total)}.` });
  if (response) add({ key: "note:response", kind: "note", step: "offer_call", actor: "frontoffice", subject: response.accepted ? `${entry.name} accepted the room` : `${entry.name} declined`, title: "Answer noted on the case", detail: response.accepted ? `Arriving ${response.arrival ?? "tonight"}` : (response.notes ?? "Declined"), text: `${agentName("frontoffice")} (AI) offered the room at ${response.clock}: ${response.accepted ? `accepted${response.arrival ? `, arriving ${response.arrival}` : ""}` : "declined"}.${response.notes ? ` ${response.notes}` : ""}` });
  if (booking?.confirmation) add({ key: "booking", kind: "booking", step: "booking", actor: "frontoffice", created: true, ref: booking.confirmation, what: `created: ${entry.roomType} · ${entry.nights} night${entry.nights === 1 ? "" : "s"} · ${qar(booking.total)}` });
}

function facilityMaintenance(w, add) {
  const { insight, workOrder: wo, po, schedule: sc, change } = w.data;
  if (wo) add({ key: "note:work_order", kind: "note", step: "work_order", actor: w.lead, subject: `Predictive work order ${wo.number} · ${wo.priority}`, title: `Work order ${wo.number} logged on the case`, detail: `${wo.trade} · ${wo.window}`, text: `${wo.raisedBy} raised ${wo.number} (${wo.type}, ${wo.priority}, ${wo.trade}) at ${wo.raisedClock}. Proposed window: ${wo.window}. Evidence: ${insight.evidence.join("; ")}.` });
  if (po) add({ key: "note:po", kind: "note", step: "po_draft", actor: "finance", subject: `Purchase order ${po.number} · ${qar(po.total)}`, title: `Purchase order ${po.number} noted on the case`, detail: `${po.vendor} · pre-approved contract`, text: `${po.draftedBy}: ${po.lines.map((l) => l.description).join("; ")} from ${po.vendor}, ${qar(po.total)} (${po.approval?.by ?? "pre-approved"}).` });
  if (sc?.accepted) add({ key: "task:schedule", kind: "task", step: "engineer_call", actor: w.lead, person: person(insight.contact, sc.engineer), department: departmentOf(w), dueClock: null, subject: `${insight.title}: ${sc.window}${wo ? ` (${wo.number})` : ""}`, text: `${insight.recommendation}\nAgreed with ${sc.engineer} at ${sc.clock}: ${sc.window}.${sc.notes ? `\nNotes: ${sc.notes}` : ""}` });
  if (change) add({ key: "note:change", kind: "note", step: "bms_change", actor: w.lead, subject: "Applied in the building management system", title: "Building change noted on the case", detail: change.change, text: `${change.appliedBy} applied at ${change.clock}: ${change.change}. ${insight.valueText ?? ""}` });
}

// The records a designed step writes in Dynamics 365 (server/d365-records.js), by their table.
const RECORD_NAME = { opportunity: "Opportunity", workorder: "Work order", case: "Case", task: "Task", note: "Note", account: "Account" };

function custom(w, add) {
  for (const step of w.steps ?? []) {
    // A record the step created or updated (an opportunity, a work order, a case, a task, a note, an account): its own
    // record, written by the step itself (never again by the case's sync), linked once Dynamics 365 has it (waiting to
    // sync, or kept in the app without Dynamics 365, it has no link yet).
    if (step.record?.table) {
      if (step.status !== "done") continue;
      const name = RECORD_NAME[step.record.table] ?? "Record";
      const number = step.record.id ?? step.d365Id ?? null;
      const subject = step.title.replace(/^Dynamics 365: /, "");
      add({ key: `record:${step.key}`, kind: "record", entity: step.record.table, step: step.key, actor: step.actor, external: { id: step.d365Url ? (number ?? step.d365Url) : null, url: step.d365Url ?? null }, subject, title: `${name}${number ? ` ${number}` : ""} ${step.record.op === "update" ? "updated" : "created"}: ${subject}`, doing: `Writing the ${name.toLowerCase()} in Dynamics 365${step.sync === "waiting" ? " (waiting to sync)" : ""}`, text: step.detail ?? "" });
      continue;
    }
    if (!step.d365Url || step.status !== "done") continue;
    add({ key: `task:${step.key}`, kind: "task", step: step.key, actor: step.actor, external: { id: step.d365Id ?? null, url: step.d365Url }, subject: step.title.replace(/^Dynamics 365: /, ""), text: step.detail ?? "" });
  }
}

const roomOf = (w) => (w.data.room ? `room ${w.data.room}` : "the guest's room");
const decidedText = (a) => (a.approved ? `approved by ${a.by}` : a.timedOut ? "no decision in time" : `rejected by ${a.by}`);
const VIA_WORDS = { teams: "in Microsoft Teams", app: "in the app" };

/** The approvals a Frontier story asked for, noted on its case. */
function approvalNotes(w, add, actor) {
  for (const [i, a] of (w.data.approvals ?? []).entries()) add({ key: `note:approval:${a.step}:${i}`, kind: "note", step: a.step, actor, subject: `${a.label}: ${decidedText(a)}`, title: "Approval noted on the case", detail: [a.amount != null ? qar(a.amount) : null, VIA_WORDS[a.via], a.comment && `“${a.comment}”`].filter(Boolean).join(" · ") || null, text: `${agentName(actor)} (AI) asked ${a.approver ?? "a manager"} at ${a.askedClock} to ${a.what}: ${decidedText(a)}${a.clock ? ` at ${a.clock}` : ""}${VIA_WORDS[a.via] ? ` ${VIA_WORDS[a.via]}` : ""}${a.comment ? ` (“${a.comment}”)` : ""}.` });
}

function frontierMedical(w, add) {
  const d = w.data;
  const doc = d.doctor;
  const who = d.patient?.who ?? "the guest";
  if (d.emergency) add({ key: "note:emergency", kind: "note", step: "report", actor: "concierge", subject: "Medical emergency: the guest was told to call 999", title: "Emergency noted on the case", detail: (d.signs ?? []).join(", ").replace(/_/g, " "), text: `${who}: ${d.symptoms}. ${agentName("concierge")} (AI) told the guest to call 999 and alerted the duty manager and security. The AI gave no medical advice.` });
  if (d.dutyResponse?.onTheWay) add({ key: "task:duty_call", kind: "task", step: "duty_call", actor: "concierge", person: person("duty_manager"), department: "frontoffice", dueClock: null, subject: `Medical emergency in ${roomOf(w)}: meet the ambulance`, text: `${CONTACTS.duty_manager.name} accepted on the phone at ${d.dutyResponse.clock}${d.dutyResponse.etaMinutes ? `: with the guest in ${d.dutyResponse.etaMinutes} min` : ""}.${d.dutyResponse.notes ? ` ${d.dutyResponse.notes}` : ""}` });
  if (doc) add({ key: "note:doctor", kind: "note", step: "doctor_call", actor: "concierge", subject: doc.hospitalAdvised ? "Doctor advised the emergency department" : `Doctor's visit at ${doc.arriveBy}`, title: "Doctor's decision noted on the case", detail: doc.hospitalAdvised ? doc.hospital : `${CONTACTS.oncall_doctor.name} · arriving ${doc.arriveBy}`, text: `${CONTACTS.oncall_doctor.name} joined ${agentName("concierge")}'s (AI) call with ${w.guestName} at ${doc.joinedClock ?? "?"} and decided: ${doc.hospitalAdvised ? `go to ${doc.hospital}` : `a room visit, arriving by ${doc.arriveBy}`}.${doc.notes ? ` Instructions: ${doc.notes}.` : ""} Only the doctor advised; the AI recorded her decision.` });
  if (d.dutyManager && !d.emergency) add({ key: "task:duty_manager", kind: "task", step: "duty_manager", actor: "frontoffice", person: person("duty_manager"), department: "frontoffice", dueClock: doc?.arriveBy ?? null, subject: `Guest medical assistance · ${roomOf(w)}${d.dutyManager.unresolved ? " · needs a person now" : ""}`, text: `${who}: ${d.symptoms}.${doc ? ` Doctor: ${doc.hospitalAdvised ? `advised ${doc.hospital}` : `visit at ${doc.arriveBy}`}.` : ""}` });
  if (d.support) add({ key: "task:room_support", kind: "task", step: "room_support", actor: "operations", person: person("housekeeping_supervisor"), department: "housekeeping", dueClock: d.support.escortAt, subject: `${d.support.ticket}: blankets and water to ${roomOf(w)}; escort the doctor at ${d.support.escortAt}`, text: "Comfort items only (no medicines). Security meets the doctor in the lobby and escorts her up." });
  if (d.fee?.posted) add({ key: "note:fee", kind: "note", step: "fee", actor: "finance", subject: `Visit fee ${qar(d.fee.amount)} posted with consent`, title: "Visit fee noted on the case", detail: "The guest agreed on the call", text: `${agentName("finance")} (AI) posted the doctor's ${qar(d.fee.amount)} visit fee to the room bill: the guest agreed on the call.` });
  if (d.followUp) add({ key: "task:follow_up", kind: "task", step: "follow_up", actor: "concierge", person: null, department: "concierge", dueClock: d.followUp.clock, due: d.followUp.due, subject: `Wellbeing call to ${w.guestName}`, text: `How is ${who}? (${d.emergency ? "a medical emergency" : "a doctor's visit"} the night before)` });
  if (stepDone(w, "booking")) add({ key: "booking", kind: "booking", step: "booking", actor: "concierge", what: d.emergency ? "medical emergency logged" : "doctor's visit logged" });
}

function frontierGroup(w, add) {
  const d = w.data;
  const lines = d.hold?.lines ?? [];
  const rooms = lines.map((l) => `${l.rooms} × ${l.roomType}`).join(" · ");
  if (d.hold?.lines?.length) add({ key: "note:hold", kind: "note", step: "rooms", actor: "frontoffice", subject: `${d.hold.ref}: ${rooms} held`, title: "Group hold noted on the case", detail: lines.map((l) => `${l.roomType} ${qar(l.bar)} → ${qar(l.rate)}`).join(" · "), text: `${agentName("frontoffice")} (AI) held ${rooms} for ${d.request.company}'s stranded group (${d.nights.join(", ")}) at ${lines.map((l) => `${qar(l.rate)} (${l.roomType})`).join(", ")}.` });
  approvalNotes(w, add, "frontoffice");
  const p = d.groupPlan;
  if (p) add({ key: "note:partners", kind: "note", step: "partners_call", actor: "transport", subject: `${p.flight} at ${p.departs} · coach ${p.pickupTime}`, title: "Flight and coach noted on the case", detail: `${p.seatsConfirmed} seats · ${p.vehicles}`, text: `Agreed on one call by ${agentName("transport")} (AI) with ${CONTACTS.travel_partner.organisation} and ${CONTACTS.coach_partner.organisation}: ${p.flight} at ${p.departs} (${p.seatsConfirmed} seats), ${p.vehicles} at the lobby at ${p.pickupTime}.${p.notes ? ` ${p.notes}` : ""}` });
  if (d.services) add({ key: "task:services", kind: "task", step: "services", actor: "operations", person: person("fnb_team"), department: "concierge", dueClock: "20:00", subject: `${d.services.ticket}: group dinner 20:00 and breakfast boxes by ${d.services.boxesBy}`, text: `${d.request.groupSize} guests · ${d.request.company}${d.request.needs ? ` · ${d.request.needs}` : ""}` });
  if (d.groupBooking) add({ key: "booking", kind: "booking", step: "booking", actor: "frontoffice", what: `group block ${d.groupBooking.ref}: ${d.groupBooking.roomNights} room-night${d.groupBooking.roomNights === 1 ? "" : "s"} · ${qar(d.groupBooking.total)}` });
}

function frontierOccasion(w, add) {
  const d = w.data;
  const q = d.quote;
  add({ key: "note:quote", kind: "note", step: "report", actor: "concierge", subject: `Package accepted: ${qar(q.total)}`, title: "Package noted on the case", detail: `Quote ${q.id} · ${q.components.length} parts`, text: `${w.guestName} accepted quote ${q.id} (${qar(q.total)}): ${q.components.map((c) => `${c.label} ${qar(c.price)}`).join("; ")}.` });
  const b = d.boatPlan;
  if (b) add({ key: "note:boat", kind: "note", step: "partners_call", actor: "transport", subject: `${b.boat} · boarding ${b.boardingTime}`, title: "Boat plan noted on the case", detail: `${b.berth} · florist ${b.floristAccess}`, text: `Agreed on one call by ${agentName("transport")} (AI) with ${CONTACTS.dhow_partner.organisation} and ${CONTACTS.florist.organisation}: ${b.boat} at ${b.berth}, boarding ${b.boardingTime}; the florist dresses the boat ${b.floristAccess}.` });
  approvalNotes(w, add, "finance");
  if (d.inHouse) add({ key: "task:in_house", kind: "task", step: "in_house", actor: "operations", person: person("fnb_team"), department: "concierge", dueClock: b ? hhmm(parseTime(b.boardingTime) - 20) : null, subject: `${d.inHouse.ticket}: dinner on board and the room surprise for ${w.guestName}`, text: q.components.filter((c) => c.inHouse).map((c) => c.label).join("; ") });
  if (d.charge) add({ key: "note:charge", kind: "note", step: "charge", actor: "finance", subject: `Package ${qar(d.charge.amount)} on the room bill`, title: "Charge noted on the case", detail: `Quote ${q.id}`, text: `${agentName("finance")} (AI) posted ${qar(d.charge.amount)} to the room bill: the guest accepted quote ${q.id}.` });
  if (stepDone(w, "booking")) add({ key: "booking", kind: "booking", step: "booking", actor: "concierge", what: `${q.occasion} booked · ${qar(q.total)}` });
}

const TYPE_OPS = { maintenance, it_incident: itIncident, airport_transfer: airportTransfer, late_checkout: lateCheckout, late_arrival: lateArrival, guest_request: guestRequest, staff_cover: staffCover, waitlist_offer: waitlistOffer, facility_maintenance: facilityMaintenance, custom, frontier_medical: frontierMedical, frontier_group: frontierGroup, frontier_occasion: frontierOccasion };

const CALL_OUTCOME = { completed: "completed", ended_by_guest: "ended", not_connected: "no answer", not_started: "did not start", declined: "declined", voicemail: "voicemail", callback_requested: "call back requested" };
const SENT = new Set(["sent", "simulated"]);
const MEDIUM = { phonecall: "call", email: "email", whatsapp: "WhatsApp message" };

/** Every call and email of the mission, logged on the case timeline (a WhatsApp step of a designed scenario too). */
function communications(w, add) {
  for (const c of w.calls ?? []) {
    if (!c.conversationId || !["done", "failed"].includes(c.status)) continue;
    const conversation = crm.getConversation(c.conversationId);
    const outcome = CALL_OUTCOME[c.outcome] && c.outcome !== "completed" ? ` · ${CALL_OUTCOME[c.outcome]}` : "";
    add({ key: `call:${c.id}`, kind: "activity", entity: "phonecall", secondary: true, step: c.step, actor: c.agent, conversationId: c.conversationId, contact: c.contact, contactName: c.contactName, subject: `Call: ${agentName(c.agent)} (AI) → ${c.contactName ?? "contact"}${outcome}`, title: `Call logged on the case: ${agentName(c.agent)} (AI) → ${c.contactName ?? "contact"}${outcome}`, detail: conversation?.aiNotes?.headline ?? conversation?.summary ?? null, practice: conversation?.transport === "simulated" });
  }
  for (const id of w.emails ?? []) {
    const e = mailer.get(id);
    if (!e || !SENT.has(e.status) || !e.workflowId) continue;
    const at = e.createdAt ?? "";
    const own = w.steps?.find((s) => s.emailId === e.id) ?? w.steps?.filter((s) => s.at && s.at <= at && (/email|notify/.test(s.key) || s.emailId)).at(-1);
    const to = `${e.to?.name ?? "the team"}${e.to?.role ? ` (${e.to.role})` : ""}`;
    add({ key: `email:${e.id}`, kind: "activity", entity: "email", secondary: true, step: own?.key ?? null, actor: e.agentKey ?? w.lead, emailId: e.id, to: e.to?.name ?? null, toRole: e.to?.role ?? null, toGuest: /^(guest|waitlist):/.test(e.to?.key ?? ""), copies: w.copies?.[e.id] ?? [], subject: `Email: ${e.subject}`, title: `Email logged on the case: to ${to}`, detail: e.subject, practice: e.status === "simulated" });
  }
  for (const step of w.steps ?? []) {
    if (!step.whatsappId) continue;
    const m = whatsapp.get(step.whatsappId);
    if (!m || !["sent", "delivered", "read", "simulated", "held"].includes(m.status)) continue;
    add({ key: `whatsapp:${m.id}`, kind: "activity", entity: "task", secondary: true, step: step.key, actor: m.agentKey ?? step.actor, messageId: m.id, subject: `WhatsApp to ${m.name ?? "the guest"}`, title: `WhatsApp logged on the case: to ${m.name ?? "the guest"}`, detail: m.text?.slice(0, 120) ?? null, practice: m.status === "simulated" });
  }
}

/** The mission's planned CRM operations, in the order they happen (the case first, its resolution last). */
export function crmPlan(w) {
  const department = departmentOf(w);
  const guest = w.guestId ? crm.get(w.guestId) : null;
  const ops = [];
  const taskLine = (op) => [DEPARTMENTS[op.department ?? department].name, op.dueClock && `due ${op.dueClock}`, op.person && `${op.person.name}${op.person.role ? ` (${op.person.role})` : ""}`].filter(Boolean).join(" · ");
  const add = (op) => ops.push({ department: op.department ?? null, ...op, ...(op.kind === "task" && !op.detail ? { detail: taskLine(op) } : {}) });
  add({ key: "case", kind: "case", step: w.steps?.[0]?.key ?? null, actor: w.lead, title: `Case {number} registered · assigned to ${DEPARTMENTS[department].name}`, doing: "Registering the case in the CRM", detail: `${DEPARTMENTS[department].name} queue · worked by ${agentName(w.lead)} (AI) · ${PRIORITY[priorityOf(w)]} priority · ${CATEGORIES[w.type] ?? "Mission"}` });
  if (w.data) TYPE_OPS[w.type]?.(w, add);
  communications(w, add);
  if (FINAL.has(w.status)) {
    const value = w.status === "completed" ? valueText(w) : null;
    const headline = value?.split(" · ")[0] ?? null;
    add({ key: "resolve", kind: "resolve", step: w.steps?.at(-1)?.key ?? null, actor: w.lead, title: w.status === "completed" ? `Case {number} resolved${headline ? ` — ${headline}` : ""}` : "Case {number} cancelled", doing: w.status === "completed" ? "Resolving the case" : "Closing the case", detail: [w.statusText, value].filter(Boolean).join(" — "), resolution: w.status === "completed" ? "resolved" : "cancelled", value });
  }
  return { department, queue: DEPARTMENTS[department].queue, category: CATEGORIES[w.type] ?? "Mission", priority: priorityOf(w), type: PROBLEMS.has(w.type) ? "Problem" : "Request", bookingRef: guest?.booking?.confirmation ?? null, contact: guest ? fullName(guest) : (w.guestName ?? null), ops };
}

const DOING = { task: (op) => `Creating the task for ${op.person?.name ?? DEPARTMENTS[op.department]?.name ?? "the team"}`, note: (op) => `Noting it on the case: ${op.subject}`, booking: (op) => `Updating booking ${op.ref ?? ""}`.trim(), route: (op) => `Assigning it to ${DEPARTMENTS[op.department]?.name ?? "the department"}`, activity: (op) => `Logging the ${MEDIUM[op.entity === "task" ? "whatsapp" : op.entity]} on the case` };
const DONE_TITLE = { task: (op) => `Task created for ${op.person?.name ?? DEPARTMENTS[op.department]?.name ?? "the team"}: ${op.subject}`, booking: (op) => `Booking ${op.ref ?? ""} ${op.created ? "" : "updated: "}${op.what}`.replace(/\s+/g, " ") };

/**
 * The mission's CRM operations as the console shows them: each planned operation with its state ("done" with the record's
 * number and link, "pending", "failed", or "off"/"excluded" when nothing is written) and the case itself.
 */
export function crmView(w) {
  const records = w.crm?.records ?? {};
  const legacy = Boolean(w.crm?.legacy);
  const mode = legacy ? "legacy" : crmMode(w);
  const plan = crmPlan(w);
  const caseRecord = records.case ?? null;
  const number = caseRecord?.number ?? null;
  // A rate change is not a customer case: nothing is planned for the CRM.
  const ops = (mode === "none" ? [] : plan.ops).map(({ text, ...op }) => {
    const r = op.external ? { id: op.external.id ?? op.external.url, url: op.external.url, at: null } : (records[op.key] ?? null);
    const ref = op.kind === "booking" ? (op.ref ?? r?.number ?? plan.bookingRef) : op.ref;
    // What a note or task says (shortened): the drawer shows it.
    const said = text && ["note", "task", "route"].includes(op.kind) ? (text.length > 360 ? `${text.slice(0, 359)}…` : text) : null;
    const view = { ...op, ref, text: said, state: r?.id ? "done" : r?.failed ? "failed" : mode === "live" ? "pending" : mode, number: op.kind === "booking" ? ref : (r?.number ?? number), url: r?.url ?? null, at: r?.at ?? null, clock: r?.clock ?? null, closed: Boolean(r?.closed), error: r?.error ?? null };
    const title = view.state === "done" ? (DONE_TITLE[op.kind]?.(view) ?? op.title ?? op.subject) : (op.doing ?? DOING[op.kind]?.(view) ?? op.title);
    return { ...view, title: title.replace("{number}", number ?? "").replace(/\s{2,}/g, " ").trim() };
  });
  return {
    system: SYSTEM,
    mode,
    ...(legacy ? { legacy } : {}),
    case: {
      number,
      id: caseRecord?.id ?? null,
      url: caseRecord?.url ?? null,
      registeredAt: caseRecord?.at ?? null,
      clock: caseRecord?.clock ?? null,
      state: records.resolve?.id ? records.resolve.resolution ?? "resolved" : caseRecord?.id ? "active" : mode === "live" ? "pending" : mode,
      department: plan.department,
      departmentName: DEPARTMENTS[plan.department].name,
      queue: plan.queue,
      routedTo: caseRecord?.queue ?? null,
      category: plan.category,
      priority: PRIORITY[plan.priority],
      type: plan.type,
      owner: AGENTS[w.lead] ? `${AGENTS[w.lead].name} · ${AGENTS[w.lead].title} (AI)` : null,
      contact: plan.contact,
      contactUrl: caseRecord?.contactUrl ?? null,
      bookingRef: plan.bookingRef,
      bookingUrl: records.booking?.url ?? caseRecord?.bookingUrl ?? null,
      testTag: config.dynamics.testTag || null,
    },
    ops,
    records,
  };
}
