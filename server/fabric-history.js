// The 90 days before the demo day, for Microsoft Fabric: the plant's telemetry from the same model the live twin runs
// (every 5 minutes), the slow story behind today's AI detections (chiller 2's bearing wearing out over a week, the diesel
// running down since the last delivery, the riser leak, lift 3's door, Wi-Fi congestion on floor 8), earlier incidents the
// agents fixed, and the hotel's days: missions, conversations, messages, check-ins and the daily KPIs. Deterministic: the
// same anchor day always gives the same rows. No real people: guests in the history are identified by tier and room only.
import { DEFAULT_ASSETS } from "./facility-assets.js";
import { GRID_KG_CO2, readings, sample, TARIFF_QAR, wobble } from "./facility.js";
import { INVENTORY, TOTAL_ROOMS } from "./inventory.js";
import { AGENTS } from "./personas.js";
import { FLOORS_BY_TYPE, ROOMS_PER_FLOOR } from "./seed-data.js";
import { csvLine as encodeCsv, HOTEL_UTC_OFFSET_H } from "./fabric-schema.js";
import { HotelHistory } from "./fabric-history-hotel.js";

const DAY_MS = 86_400_000;
const MIN_MS = 60_000;
// Staff time a mission would take by hand (the same estimates as the value rules in mission-value.js) and per conversation or kiosk check-in.
const STAFF_MINUTES = { maintenance: 20, airport_transfer: 30, late_arrival: 25, late_checkout: 15, waitlist_offer: 20, guest_request: 12, it_incident: 25, staff_cover: 45, facility_maintenance: 40, custom: 15 };
const MINUTES_PER_CONVERSATION = 5;
const MINUTES_PER_SELF_CHECK_IN = 6;

// ---- seeded randomness: the same key always gives the same sequence ----
function seedOf(text) {
  let h = 1779033703 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return h >>> 0;
}
function random(key) {
  let a = seedOf(key);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const span = (r, lo, hi) => lo + (hi - lo) * r();
const int = (r, lo, hi) => Math.floor(span(r, lo, hi + 1));
const pick = (r, list) => list[Math.floor(r() * list.length)];
function weighted(r, table) {
  const entries = Object.entries(table);
  let x = r() * entries.reduce((sum, [, w]) => sum + w, 0);
  for (const [value, w] of entries) if ((x -= w) < 0) return value;
  return entries.at(-1)[0];
}
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round = (v, digits = 0) => Math.round(v * 10 ** digits) / 10 ** digits;

// ---- the story: values x days before the demo day (x = 0 at its midnight, 0.5 at noon the day before) ----
function lerp(points, x) {
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [x1, v1] = points[i];
    if (x <= x1) {
      const [x0, v0] = points[i - 1];
      return v0 + ((v1 - v0) * (x - x0)) / (x1 - x0);
    }
  }
  return points.at(-1)[1];
}
// Today's value at midnight, then the last six days at noon (yesterday first), then the usual level.
const recent = (today, lastSix, usual) => [[0, today], ...lastSix.map((v, i) => [i + 0.5, v]), [6.5, usual]];
const C2_VIBRATION = recent(4.9, [4.8, 3.9, 3.2, 2.7, 2.5, 2.4], 2.3);
const LEAK = recent(0.9, [0.86, 0.71, 0.42, 0.16, 0.18, 0.15], 0.15);
const DOOR_CLOSE = recent(3.6, [3.5, 3.3, 3.2, 3.0, 3.0, 2.9], 2.9);
const RETRIES = recent(31, [22, 14, 9, 5, 6, 5], 5);
// The tank since the last delivery (6.6 days ago); before that a delivery about every 8 days.
const DIESEL = [[0, 3_820], [0.5, 4_200], [1.5, 4_800], [2.5, 5_400], [3.5, 6_000], [4.5, 6_600], [5.5, 7_150], [6.59, 7_720]];
const DELIVERY_X = 6.6;
const DELIVERY_EVERY = 8.1;
// Chiller 1 had the same bearing fault six weeks ago: the AI found it and the engineers replaced the bearing overnight.
const C1_INCIDENT = [[41, 4.6], [44, 3.4], [47, 2.2]];

export function storyAt(x) {
  const settle = (points, usual, spread, key) => (x <= 6.5 ? lerp(points, x) : usual + spread * wobble(key, x));
  const c2 = settle(C2_VIBRATION, 2.3, 0.06, "h-c2");
  const doorClose = settle(DOOR_CLOSE, 2.9, 0.03, "h-door");
  return {
    c2Vibration: c2,
    c2KwPerTr: 0.605 + 0.04 * clamp((c2 - 2.3) / 2.6, 0, 1),
    c1Vibration: x >= 41 && x <= 47 ? lerp(C1_INCIDENT, x) : 2.1,
    litres: x <= DELIVERY_X ? lerp(DIESEL, x) : 3_350 + 540 * ((x - DELIVERY_X) % DELIVERY_EVERY),
    leak: settle(LEAK, 0.15, 0.04, "h-leak"),
    doorClose,
    doorPeak: 4.1 + ((doorClose - 2.9) / 0.7) * 0.9,
    retries: settle(RETRIES, 5, 1.5, "h-retries"),
    // Early July was hotter: up to 7 °C above today's weather, cooling down towards October.
    outdoorOffset: 7 * Math.min(1, x / 90) ** 0.9 + 0.8 * wobble("h-season", x / 2),
  };
}

/** The share of the hotel's work the AI agents took on, from about a third 90 days ago to all of it today. */
const adoption = (x) => 0.32 + 0.68 * Math.max(0, 1 - x / 90) ** 1.1;
/** Passport self check-in at the lobby avatar went live 45 days ago. */
const kioskShare = (x) => (x > 45 ? 0 : 0.1 + 0.32 * (1 - x / 45));

function occupancyOn(dateUtc, x) {
  const week = [0, -0.04, -0.03, 0, 0.05, 0.07, 0.04][new Date(dateUtc).getUTCDay()];
  const summer = -0.07 * Math.min(1, x / 90);
  const forum = x < 4 ? 0.05 : 0;
  return clamp(0.82 + week + summer + forum + 0.035 * wobble("h-occ", x / 2), 0.55, 0.97);
}

// ---- the hotel's vocabulary ----
const ROOM_TYPE_WEIGHTS = Object.fromEntries(Object.entries(INVENTORY).map(([type, t]) => [type, t.rooms]));
const pad2 = (n) => String(n).padStart(2, "0");
const roomOf = (r, type) => `${pad2(int(r, ...FLOORS_BY_TYPE[type]))}${pad2(int(r, 1, ROOMS_PER_FLOOR))}`;
const TIERS = { Member: 48, Silver: 22, Gold: 20, Platinum: 10 };
// Arrival hours (check-in from 14:00), conversation and mission hours.
const ARRIVAL_HOURS = { 0: 0.3, 1: 0.2, 2: 0.2, 3: 0.2, 4: 0.2, 5: 0.3, 6: 0.4, 7: 0.6, 8: 0.7, 9: 0.8, 10: 0.9, 11: 1, 12: 1.4, 13: 1.8, 14: 3.2, 15: 3.4, 16: 3.2, 17: 2.8, 18: 2.6, 19: 2.4, 20: 2.2, 21: 1.8, 22: 1.4, 23: 1 };
const DAY_HOURS = { 0: 0.4, 1: 0.2, 2: 0.15, 3: 0.1, 4: 0.1, 5: 0.2, 6: 0.6, 7: 1.4, 8: 2, 9: 2.2, 10: 2.3, 11: 2.2, 12: 2, 13: 2, 14: 2.2, 15: 2.2, 16: 2.1, 17: 2.1, 18: 2.2, 19: 2.3, 20: 2.1, 21: 1.7, 22: 1.2, 23: 0.8 };
const NATIONALITIES = { QAT: 12, SAU: 8, ARE: 5, KWT: 3, OMN: 2, BHR: 2, GBR: 9, USA: 7, IND: 10, PAK: 4, DEU: 5, FRA: 4, ITA: 3, ESP: 2, CHN: 5, JPN: 3, KOR: 2, AUS: 3, EGY: 4, JOR: 2, LBN: 2, TUR: 3, PHL: 2, CAN: 2, NLD: 1, BRA: 1, ZAF: 1 };
const GCC = new Set(["QAT", "SAU", "ARE", "KWT", "OMN", "BHR"]);
const REFERRALS = { "Name on the document differs from the booking": 35, "Photo page could not be read (glare)": 30, "No booking arriving today": 20, "Passport expires during the stay": 15 };

const MISSIONS = {
  guest_request: { weight: 30, label: "Guest request", lead: "operations", minutes: [4, 25], steps: [5, 7], calls: [0, 2], emails: [1, 2], via: "conversation", titles: ["Extra pillows", "Baby cot", "Dinner reservation", "Iron and board", "Birthday cake", "Desert safari", "Airport fast track", "Extra towels", "Prayer mat", "Late-night room service"] },
  maintenance: { weight: 16, label: "Room maintenance", lead: "operations", minutes: [18, 75], steps: [6, 8], calls: [1, 2], emails: [1, 3], via: "conversation", titles: ["AC not cooling", "Leaking tap", "Door lock battery", "TV not working", "Slow shower drain", "Light fused", "Noisy minibar"] },
  airport_transfer: { weight: 12, label: "Luxury airport transfer", lead: "transport", minutes: [6, 20], steps: [7, 9], calls: [1, 3], emails: [2, 4], via: "conversation", titles: ["Pickup from Hamad International", "Transfer to the airport", "Chauffeur for a city tour"] },
  late_checkout: { weight: 10, label: "Overdue check-out", lead: "operations", minutes: [8, 35], steps: [5, 7], calls: [1, 2], emails: [1, 2], via: "watch", titles: ["Room still occupied after 12:30"] },
  late_arrival: { weight: 8, label: "Late arrival", lead: "frontoffice", minutes: [10, 45], steps: [6, 8], calls: [1, 3], emails: [1, 3], via: "watch", titles: ["Guest not arrived by the expected time"] },
  it_incident: { weight: 7, label: "Guest Wi-Fi incident", lead: "it", minutes: [12, 60], steps: [6, 8], calls: [1, 2], emails: [2, 3], via: "conversation", titles: ["Wi-Fi keeps dropping", "Casting to the TV fails", "Slow internet"] },
  waitlist_offer: { weight: 6, label: "Waitlist resale", lead: "frontoffice", minutes: [15, 60], steps: [5, 7], calls: [1, 2], emails: [2, 3], via: "operator", titles: ["Released room offered to the waitlist"] },
  staff_cover: { weight: 4, label: "Shift cover", lead: "hr", minutes: [20, 90], steps: [5, 6], calls: [2, 4], emails: [2, 3], via: "operator", titles: ["Housekeeping evening shift cover", "Night audit cover", "Banquet server cover"] },
  custom: { weight: 3, label: "Designed scenario", lead: "concierge", minutes: [5, 30], steps: [4, 8], calls: [0, 2], emails: [1, 3], via: "watch", titles: ["VIP arrival welcome", "Anniversary surprise", "Group check-in"] },
};
// Each mission type's steps as in server/playbooks ([key, actor, title]; "booking" is done by the mission's lead).
const PLAYBOOK_STEPS = {
  guest_request: [["request", "concierge", "Guest asked for something"], ["triage", "operations", "Raise the service request and pick who arranges it"], ["assign_call", "operations", "Assign it to the right person"], ["ticket_email", "operations", "Hand over the service ticket"], ["guest_call", "concierge", "Confirm it with the guest"], ["booking", "booking", "Log it on the booking in the CRM"]],
  maintenance: [["report", "concierge", "Guest reported a problem in the room"], ["work_order", "operations", "Raise a work order and set the priority"], ["dispatch_call", "operations", "Assign the job to the duty engineer"], ["work_order_email", "operations", "Issue the work order to Engineering"], ["guest_call", "concierge", "Update the guest with the engineer's ETA"], ["booking", "booking", "Log it on the booking in the CRM"]],
  airport_transfer: [["request", "concierge", "Guest asked for an airport transfer"], ["vendor_call", "transport", "Book the car with the luxury transport partner"], ["po_draft", "finance", "Check the quote and draft the purchase order"], ["approval", "finance", "Finance Manager approves the purchase order"], ["po_email", "finance", "Issue the purchase order to the partner"], ["guest_email", "concierge", "Confirm the chauffeur details to the guest"], ["booking", "booking", "Confirm the transfer on the booking in the CRM"]],
  late_checkout: [["detect", "operations", "Spot a room not vacated after check-out time"], ["options", "finance", "Price the late check-out options per policy"], ["guest_call", "concierge", "Agree a check-out plan with the guest"], ["charge", "finance", "Post or waive the late check-out charge"], ["housekeeping", "operations", "Re-plan housekeeping and tonight's room assignment"], ["transfer", "transport", "Hand the airport ride to the transport agent"], ["email", "concierge", "Confirm the plan to the guest"], ["booking", "booking", "Update the booking in the CRM"]],
  late_arrival: [["detect", "frontoffice", "Spot the overdue arrival on the hotel clock"], ["policy", "frontoffice", "Check the guarantee and the late-arrival policy"], ["guest_call", "frontoffice", "Call the guest"], ["decision", "frontoffice", "Hold the room or record a no-show"], ["no_show_charge", "finance", "Post the no-show charge per policy"], ["pickup", "transport", "Move the airport pickup with the partner"], ["release", "frontoffice", "Release the room-nights to inventory"], ["emails", "frontoffice", "Notify the guest and the team"], ["booking", "booking", "Update the booking in the CRM"]],
  it_incident: [["report", "concierge", "Guest reported a Wi-Fi problem"], ["diagnostics", "it", "Open an incident and run network diagnostics"], ["remediation", "it", "Apply automated fixes"], ["escalation_call", "it", "Escalate to the on-call network engineer"], ["incident_email", "it", "File the incident with the IT service desk"], ["guest_email", "concierge", "Give the guest a premium Wi-Fi pass"], ["booking", "booking", "Log it on the booking in the CRM"]],
  waitlist_offer: [["match", "frontoffice", "Match the released room to the waitlist"], ["pricing", "finance", "Price the offer against the guest's budget"], ["offer_call", "frontoffice", "Offer the room to the waitlisted guest"], ["booking", "frontoffice", "Create the booking in the CRM"], ["confirmation_email", "frontoffice", "Confirm the booking to the guest"], ["revenue_email", "finance", "Report the recovered revenue to Finance"]],
  staff_cover: [["request", "operations", "Operations flagged a short-staffed shift"], ["shortlist", "hr", "Shortlist standby staff against roster rules"], ["offer_calls", "hr", "Offer the shift until someone accepts"], ["roster", "hr", "Update the roster"], ["confirmation_email", "hr", "Confirm the shift to the colleague"], ["supervisor_email", "hr", "Brief the housekeeping supervisor"]],
  facility_maintenance: [["detect", "operations", "AI spots it in the IoT sensor data"], ["work_order", "operations", "Raise a predictive work order"], ["po_draft", "finance", "Order the parts or fuel"], ["engineer_call", "operations", "Agree the work window with the engineer"], ["bms_change", "operations", "Apply the change in the building management system"], ["work_order_email", "operations", "Issue the plan to the team"], ["monitor", "operations", "Watch the sensors for the effect"]],
  custom: [["trigger", "concierge", "The scenario's trigger fired"], ["guest_call", "concierge", "Call the guest"], ["handoff", "operations", "Hand the task to the right colleague"], ["email", "concierge", "Email the confirmation"], ["booking", "booking", "Log it on the booking in the CRM"]],
};
const FINAL_TEXT = { completed: "Completed", cancelled: "Cancelled", rejected: "Rejected" };

/** A finished mission's events as the live feed writes them: started, each step, finished (derived, no randomness). */
function missionEvents(m) {
  const steps = (PLAYBOOK_STEPS[m.Type] ?? PLAYBOOK_STEPS.custom).slice(0, Math.max(1, m.Steps));
  const done = m.Status === "completed" ? steps.length : Math.ceil(steps.length / 2);
  const base = { MissionId: m.MissionId, Type: m.Type, Label: m.Label, Lead: m.Lead, Trigger: m.Trigger, GuestId: m.GuestId, Source: "history" };
  const startedAt = new Date(m.StartedAt).getTime();
  const spanMs = new Date(m.Timestamp).getTime() - startedAt;
  const rows = [{ ...base, Timestamp: new Date(startedAt), Status: "working", StatusText: "Starting", Step: "", StepTitle: "", StepStatus: "", Actor: m.Lead }];
  steps.forEach(([key, actor, title], i) => {
    rows.push({ ...base, Timestamp: new Date(startedAt + (spanMs * (i + 1)) / (steps.length + 1)), Status: "working", StatusText: `Step ${i + 1} of ${steps.length}`, Step: key, StepTitle: title, StepStatus: i < done ? "done" : "skipped", Actor: actor === "booking" ? m.Lead : actor });
  });
  rows.push({ ...base, Timestamp: new Date(m.Timestamp), Status: m.Status, StatusText: FINAL_TEXT[m.Status] ?? m.Status, Step: "", StepTitle: "", StepStatus: "", Actor: m.Lead });
  return rows;
}
const TOPICS = {
  pre_arrival: ["Arrival time", "Airport transfer", "Early check-in", "Room preferences"],
  checkin_followup: ["Room comfort", "Dining", "Spa booking", "Housekeeping"],
  checkout: ["Late check-out", "Bill", "Airport transfer"],
  feedback: ["Stay feedback", "Loyalty points", "Return visit"],
  inbound: ["Booking change", "Restaurant booking", "Spa booking", "Bill", "Directions", "Room issue"],
  concierge: ["Doha tips", "Dining", "Spa", "Bill", "Upgrade", "Breakfast"],
  agent_call: ["Pickup details", "Work order", "Approval", "Shift cover", "Incident"],
  whatsapp: ["Airport transfer", "Late check-out", "Restaurant booking", "Extra towels", "Wi-Fi"],
  sms: ["Pickup details", "Late check-out", "Arrival time"],
};
// Earlier detections the agents handled (the facility twin's categories, on the hotel's real assets).
const PAST_DETECTIONS = [
  { id: "chiller-3-bearing", assetId: "chiller-3", category: "Predictive maintenance", severity: "medium", title: "Chiller 3 bearing temperature rising", value: [28_000, 46_000], agent: "operations", effect: "scheduled", hours: [6, 20] },
  { id: "kitchen-cr1", assetId: "kitchen", category: "Food safety", severity: "high", title: "Cold room 1 above 5 °C: door left ajar", value: [8_000, 15_000], agent: "operations", effect: "resolved", hours: [0.3, 1.2] },
  { id: "kitchen-cr2", assetId: "kitchen", category: "Food safety", severity: "medium", title: "Cold room 2 compressor short-cycling", value: [6_000, 12_000], agent: "operations", effect: "scheduled", hours: [4, 18] },
  { id: "pool-ph", assetId: "pool", category: "Guest experience", severity: "low", title: "Pool pH drifting above 7.6", value: [1_200, 2_000], agent: "operations", effect: "resolved", hours: [1, 4] },
  { id: "tower-fan", assetId: "towers", category: "Predictive maintenance", severity: "medium", title: "Cooling tower CT2 fan belt slipping", value: [5_000, 8_000], agent: "operations", effect: "scheduled", hours: [8, 26] },
  { id: "ahu-filter", assetId: "air", category: "Comfort", severity: "low", title: "AHU-B2 filter pressure drop high", value: [1_800, 2_600], agent: "operations", effect: "scheduled", hours: [6, 30] },
  { id: "wifi-congestion", assetId: "wifi", category: "Guest experience", severity: "low", title: "Wi-Fi congestion on a conference floor", value: [3_000, 5_000], agent: "it", effect: "resolved", hours: [0.5, 3] },
  { id: "riser-leak", assetId: "water-roof", category: "Water", severity: "medium", title: "Probable leak on a water riser", value: [10_000, 18_000], agent: "operations", effect: "scheduled", hours: [4, 20] },
  { id: "lift-door", assetId: "lifts", category: "Predictive maintenance", severity: "medium", title: "Lift door operator degrading", value: [6_000, 9_000], agent: "operations", effect: "scheduled", hours: [8, 30] },
  { id: "energy-setpoint", assetId: "energy", category: "Energy", severity: "low", title: "Cut chiller energy 7% this afternoon", value: [1_800, 2_400], agent: "operations", effect: "resolved", hours: [0.1, 0.4] },
  { id: "ballroom-air", assetId: "air", category: "Comfort", severity: "low", title: "Ballroom CO₂ rising during an event", value: [0, 0], agent: "operations", effect: "resolved", hours: [0.2, 0.5] },
  { id: "ev-charger", assetId: "ev", category: "Guest experience", severity: "low", title: "EV charger 4 failing sessions", value: [900, 1_500], agent: "it", effect: "resolved", hours: [2, 10] },
  { id: "solar-soiling", assetId: "solar", category: "Energy", severity: "low", title: "Solar output 9% below forecast: panels need cleaning", value: [1_500, 2_200], agent: "operations", effect: "scheduled", hours: [10, 40] },
];

/** The detections in the history: today's open ones as they first appeared, and the earlier incidents, all resolved. */
function plannedDetections(days) {
  const r = random("h-detections");
  const list = [
    // Still open on the demo day: when the AI first raised them (the live twin carries them on).
    { id: "chiller-2-bearing", assetId: "chiller-2", category: "Predictive maintenance", severity: "medium", title: "Chiller 2 bearing is wearing out", confidence: 0.91, valueQar: 45_200, agent: "operations", openX: 0.83 },
    { id: "wifi-floor8", assetId: "wifi", category: "Guest experience", severity: "low", title: "Wi-Fi congestion on floor 8", confidence: 0.88, valueQar: 4_200, agent: "it", openX: 1.37 },
    { id: "riser-leak", assetId: "water-roof", category: "Water", severity: "medium", title: "Probable leak on water riser R2 (floors 12-17)", confidence: 0.84, valueQar: 15_900, agent: "operations", openX: 2.05 },
    { id: "lift-3-door", assetId: "lifts", category: "Predictive maintenance", severity: "medium", title: "Lift 3 door operator is degrading", confidence: 0.82, valueQar: 8_500, agent: "operations", openX: 2.0 },
    { id: "diesel-autonomy", assetId: "diesel", category: "Resilience", severity: "medium", title: "Diesel reserve is below the 24-hour policy", confidence: 0.97, valueQar: 9_600, agent: "operations", openX: 4.4 },
    // Six weeks ago: the same bearing fault on chiller 1, found early and fixed overnight.
    { id: "chiller-1-bearing", assetId: "chiller-1", category: "Predictive maintenance", severity: "medium", title: "Chiller 1 bearing is wearing out", confidence: 0.9, valueQar: 44_800, agent: "operations", openX: 43.2, progressX: 43.15, closeX: 41.0, effect: "scheduled" },
  ];
  // Every diesel delivery followed a reserve warning about a day before.
  for (let x = DELIVERY_X; x < days; x += DELIVERY_EVERY) list.push({ id: "diesel-autonomy", assetId: "diesel", category: "Resilience", severity: "medium", title: "Diesel reserve is below the 24-hour policy", confidence: 0.97, valueQar: 9_600, agent: "operations", openX: x + 1.15, progressX: x + 1.1, closeX: x, effect: "refuel" });
  for (let x = days - 1.5; x > 7.5; x -= span(r, 1.2, 3.2)) {
    const d = pick(r, PAST_DETECTIONS);
    const openX = x;
    const progressX = openX - span(r, 0.005, 0.06);
    list.push({ ...d, confidence: round(span(r, 0.8, 0.96), 2), valueQar: Math.round(span(r, ...d.value) / 100) * 100, openX, progressX, closeX: progressX - span(r, ...d.hours) / 24 });
  }
  return list.filter((d) => d.openX < days);
}

// The tables the history had first; the business tables (server/fabric-history-hotel.js) come when `tables` asks for them.
const BASE_TABLES = new Set(["Telemetry", "PlantState", "Detections", "Missions", "MissionEvents", "Conversations", "Messages", "CheckIns", "DailyKpis"]);

/**
 * Every history row as [table, CSV line], oldest day first. `anchorDay` is the demo day (YYYY-MM-DD, hotel time); the
 * history covers the `days` before it, telemetry every `stepMin` minutes. `onDay` gets each day's KPI row. With `raw`,
 * rows come as objects instead of CSV lines. `tables` (a Set) picks the tables; by default the original nine. Every
 * table's rows are the same whichever tables are picked.
 */
export function* historyRows({ anchorDay, days = 90, stepMin = 5, onDay = () => {}, raw = false, tables = null }) {
  const csvLine = raw ? (_table, row) => row : encodeCsv;
  const want = (table) => (tables ? tables.has(table) : BASE_TABLES.has(table));
  const out = (table, row) => (want(table) ? [[table, csvLine(table, row)]] : []);
  const business = new HotelHistory({ anchorDay, days, want });
  const plant = want("Telemetry") || want("PlantState") || want("DailyKpis");
  const anchorUtc = Date.parse(`${anchorDay}T00:00:00Z`) - HOTEL_UTC_OFFSET_H * 3_600_000;
  const at = (x) => new Date(anchorUtc - x * DAY_MS);
  const detections = plannedDetections(days);
  const openAt = (x) => detections.filter((d) => d.openX >= x && (d.closeX == null || d.closeX < x)).length;
  let missionNo = 0;
  const missionId = () => `WF-H${(++missionNo).toString(16).toUpperCase().padStart(5, "0")}`;

  // Facility missions for the detections the agents acted on.
  const facilityMissions = new Map();
  for (const d of detections) if (d.progressX != null) facilityMissions.set(d, missionId());

  for (let k = days; k >= 1; k--) {
    const dayStart = anchorUtc - k * DAY_MS;
    const date = new Date(Date.parse(`${anchorDay}T00:00:00Z`) - k * DAY_MS);
    const dateKey = date.toISOString().slice(0, 10);
    const xNoon = k - 0.5;
    const occ = occupancyOn(date.getTime(), xNoon);
    const r = random(`h-day|${dateKey}`);

    // ---- telemetry and the plant, every stepMin minutes ----
    let loadKwh = 0;
    let solarKwh = 0;
    let gridKwh = 0;
    for (let m = 0; plant && m < 1440; m += stepMin) {
      const tMs = dayStart + m * MIN_MS;
      const x = (anchorUtc - tMs) / DAY_MS;
      const s = sample(tMs / 1000, m, occ, {}, storyAt(x));
      const now = readings(s);
      const Timestamp = new Date(tMs).toISOString();
      for (const a of want("Telemetry") ? DEFAULT_ASSETS : []) {
        for (const metric of now[a.id]) {
          yield ["Telemetry", csvLine("Telemetry", { Timestamp, AssetId: a.id, Asset: a.name, Kind: a.kind, Zone: a.zone, SystemName: a.system, Metric: metric.key, Label: metric.label, Value: metric.value, Unit: metric.unit, State: metric.state, Source: "history" })];
        }
      }
      yield* out("PlantState", {
          Timestamp,
          OutdoorC: round(s.outdoor, 1),
          CoolingLoadPct: round(s.cooling, 1),
          OccupancyPct: round(occ * 100, 1),
          LoadKw: round(s.loadKw),
          SolarKw: round(s.solarKw),
          GridKw: round(s.gridKw),
          ChillerKw: round(s.chillerKw),
          EvKw: round(s.evKw, 1),
          WaterFlowM3h: round(s.flow, 1),
          DieselLitres: round(s.litres),
          AutonomyH: round(s.autonomy, 1),
          WifiClients: round(s.clients),
          CostQarPerHour: round(s.gridKw * TARIFF_QAR, 1),
          Co2KgPerHour: round(s.gridKw * GRID_KG_CO2, 1),
          OpenDetections: openAt(x),
          Source: "history",
      });
      loadKwh += (s.loadKw * stepMin) / 60;
      solarKwh += (s.solarKw * stepMin) / 60;
      gridKwh += (s.gridKw * stepMin) / 60;
    }

    const timeOn = (hours, r2 = r) => new Date(dayStart + (Number(weighted(r2, hours)) * 60 + span(r2, 0, 59)) * MIN_MS);
    const a = adoption(xNoon);

    // ---- detections that changed on this day, and their missions ----
    let detectionsOpened = 0;
    let workOrders = 0;
    const missionRows = [];
    const facilityToday = [];
    for (const d of detections) {
      const inDay = (x) => x != null && x <= k && x > k - 1;
      const base = { DetectionId: d.id, AssetId: d.assetId, Category: d.category, Severity: d.severity, Title: d.title, Confidence: d.confidence, ValueQar: d.valueQar, Agent: d.agent, Source: "history" };
      const mission = facilityMissions.get(d) ?? "";
      if (inDay(d.openX)) {
        detectionsOpened += 1;
        yield* out("Detections", { ...base, Timestamp: at(d.openX), State: "open", MissionId: "" });
      }
      if (inDay(d.progressX)) yield* out("Detections", { ...base, Timestamp: at(d.progressX), State: "in_progress", MissionId: mission });
      if (inDay(d.closeX)) {
        yield* out("Detections", { ...base, Timestamp: at(d.closeX), State: d.effect === "scheduled" ? "scheduled" : "resolved", MissionId: mission });
        workOrders += 1;
        facilityToday.push({ detection: d, missionId: mission, startedAt: at(d.progressX) });
        const rm = random(`h-fm|${mission}`);
        missionRows.push({
          Timestamp: at(d.closeX),
          MissionId: mission,
          Type: "facility_maintenance",
          Label: "Predictive maintenance",
          Title: d.title,
          Lead: d.agent,
          Trigger: "iot",
          Status: "completed",
          StartedAt: at(d.progressX),
          DurationMin: round((d.progressX - d.closeX) * 1440, 1),
          Steps: 7,
          Calls: int(rm, 1, 2),
          Emails: int(rm, 2, 3),
          Agents: d.effect === "refuel" ? [d.agent, "finance"] : [d.agent],
          GuestId: "",
          GuestTier: "",
          StaffMinutes: STAFF_MINUTES.facility_maintenance,
          Source: "history",
        });
      }
    }

    // ---- the agents' missions ----
    const missionCount = Math.round(a * (13 + 14 * occ) * span(r, 0.85, 1.15));
    let staffMinutes = 0;
    for (let i = 0; i < missionCount; i++) {
      const type = weighted(r, Object.fromEntries(Object.entries(MISSIONS).map(([key, m]) => [key, m.weight])));
      const def = MISSIONS[type];
      const startedAt = timeOn(DAY_HOURS);
      const minutes = round(span(r, ...def.minutes), 1);
      const status = weighted(r, { completed: 94, cancelled: 3, rejected: 3 });
      const guest = ["guest_request", "maintenance", "airport_transfer", "late_checkout", "late_arrival", "it_incident", "custom"].includes(type);
      const roomType = weighted(r, ROOM_TYPE_WEIGHTS);
      const trigger = def.via === "conversation" ? (r() < 0.78 ? "conversation" : "operator") : def.via;
      const agents = [...new Set([def.lead, trigger === "conversation" ? "concierge" : null, type === "airport_transfer" || (type === "maintenance" && r() < 0.3) ? "finance" : null].filter(Boolean))];
      if (type === "maintenance") workOrders += status === "completed" ? 1 : 0;
      missionRows.push({
        Timestamp: new Date(startedAt.getTime() + minutes * MIN_MS),
        MissionId: missionId(),
        Type: type,
        Label: def.label,
        Title: guest && type !== "airport_transfer" ? `${pick(r, def.titles)} · room ${roomOf(r, roomType)}` : pick(r, def.titles),
        Lead: def.lead,
        Trigger: trigger,
        Status: status,
        StartedAt: startedAt,
        DurationMin: minutes,
        Steps: int(r, ...def.steps),
        Calls: int(r, ...def.calls),
        Emails: int(r, ...def.emails),
        Agents: agents,
        GuestId: "",
        GuestTier: guest ? weighted(r, TIERS) : "",
        StaffMinutes: status === "completed" ? STAFF_MINUTES[type] : 0,
        Source: "history",
      });
    }
    for (const row of missionRows) {
      staffMinutes += row.StaffMinutes;
      yield* out("Missions", row);
      if (want("MissionEvents")) for (const event of missionEvents(row)) yield ["MissionEvents", csvLine("MissionEvents", event)];
    }

    // ---- conversations ----
    const conversationCount = Math.round(a * (52 + 60 * occ) * span(r, 0.9, 1.1));
    const positiveShare = 0.7 + 0.14 * (1 - xNoon / 90);
    let positive = 0;
    let callMinutes = 0;
    const talks = { total: conversationCount, guest: 0, voice: 0, negative: 0, handoffs: 0, concierge: 0, conciergeMinutes: 0 };
    for (let i = 0; i < conversationCount; i++) {
      const channel = weighted(r, { phone: 20, inbound: 17, concierge: 13, agent: 18, whatsapp: 21, sms: 11 });
      const purpose = channel === "phone" ? weighted(r, { pre_arrival: 35, checkin_followup: 25, checkout: 20, feedback: 20 }) : { inbound: "inbound", concierge: "concierge", agent: "agent_call", whatsapp: "whatsapp", sms: "sms" }[channel];
      const agentKey = channel === "agent" ? weighted(r, { transport: 30, operations: 35, finance: 10, hr: 8, it: 9, frontoffice: 8 }) : "concierge";
      const chat = channel === "whatsapp" || channel === "sms";
      const durationSec = Math.round(span(r, ...{ phone: [70, 380], inbound: [50, 330], concierge: [45, 280], agent: [40, 210], whatsapp: [90, 1500], sms: [60, 900] }[channel]));
      const sentiment = r() < positiveShare ? "positive" : r() < 0.82 ? "neutral" : "negative";
      positive += sentiment === "positive" ? 1 : 0;
      if (!chat) callMinutes += durationSec / 60;
      const outcome = channel === "phone" ? weighted(r, { completed: 80, changes_requested: 7, callback_requested: 5, voicemail: 5, declined: 3 }) : weighted(r, { completed: 84, changes_requested: 8, callback_requested: 6, ended_by_guest: 2 });
      const topics = [...new Set(Array.from({ length: int(r, 1, 3) }, () => pick(r, TOPICS[purpose])))];
      const row = {
        Timestamp: new Date(timeOn(DAY_HOURS).getTime() + durationSec * 1000),
        ConversationId: `H-${dateKey.replace(/-/g, "")}-${pad2(i)}${int(r, 100, 999)}`,
        Channel: channel,
        Purpose: purpose,
        AgentKey: agentKey,
        Agent: AGENTS[agentKey]?.name ?? agentKey,
        GuestId: "",
        GuestTier: channel === "agent" ? "" : weighted(r, TIERS),
        Language: weighted(r, { English: 66, Arabic: 26, "English, Arabic": 8 }),
        DurationSec: durationSec,
        Turns: chat ? int(r, 4, 14) : Math.max(4, Math.round(durationSec / span(r, 11, 17))),
        Actions: int(r, 0, chat ? 3 : 6),
        CrmWrites: int(r, 0, 3),
        Handoffs: channel === "agent" ? 0 : weighted(r, { 0: 70, 1: 24, 2: 6 }),
        Outcome: outcome,
        Sentiment: sentiment,
        Topics: topics,
        AiGuest: false,
        Source: "history",
      };
      talks.guest += channel === "agent" ? 0 : 1;
      talks.voice += chat ? 0 : 1;
      talks.negative += sentiment === "negative" ? 1 : 0;
      talks.handoffs += Number(row.Handoffs) || 0;
      if (channel === "concierge") {
        talks.concierge += 1;
        talks.conciergeMinutes += durationSec / 60;
      }
      yield* out("Conversations", row);
    }
    talks.callMinutes = callMinutes;

    // ---- messages (metadata only) ----
    const messageCount = Math.round(a * (95 + 60 * occ) * span(r, 0.9, 1.1));
    const messages = { email: 0, whatsapp: 0, sms: 0 };
    for (let i = 0; i < messageCount; i++) {
      const channel = weighted(r, { email: 42, whatsapp: 36, sms: 22 });
      messages[channel] += 1;
      const direction = channel === "email" || r() < 0.6 ? "outbound" : "inbound";
      const kind =
        channel === "email"
          ? weighted(r, { guest_confirmation: 18, work_order: 14, service_ticket: 14, purchase_order: 8, approval_request: 6, incident_report: 6, front_desk_callback: 8, shift_confirmation: 5, roster_update: 4, checkout_plan: 7, welcome_prep: 6, revenue_recovered: 4 })
          : direction === "inbound"
            ? "guest_message"
            : weighted(r, { chat: 60, update: 30, pickup_meetup: 10 });
      const agentKey = channel === "email" ? weighted(r, { operations: 35, transport: 15, frontoffice: 15, finance: 12, it: 10, hr: 8, concierge: 5 }) : "concierge";
      yield* out("Messages", { Timestamp: timeOn(DAY_HOURS), MessageId: `HM-${dateKey.replace(/-/g, "")}-${i}`, Channel: channel, Direction: direction, Kind: kind, AgentKey: agentKey, GuestId: "", Status: r() < 0.98 ? "delivered" : "failed", Source: "history" });
    }

    // ---- arrivals: passport self check-in at the lobby avatar, or the front desk ----
    const roomsSold = Math.round(TOTAL_ROOMS * occ);
    const arrivals = Math.round((roomsSold / 2.7) * span(r, 0.85, 1.15));
    const departures = Math.round((roomsSold / 2.7) * span(r, 0.85, 1.15));
    const share = kioskShare(xNoon);
    let selfCheckIns = 0;
    const checkIns = [];
    for (let i = 0; i < arrivals; i++) {
      const kiosk = r() < share;
      const nationality = weighted(r, NATIONALITIES);
      const roomType = weighted(r, ROOM_TYPE_WEIGHTS);
      const referred = kiosk && r() < 0.06;
      const reason = referred ? weighted(r, REFERRALS) : "";
      if (kiosk && !referred) selfCheckIns += 1;
      const docType = kiosk ? (GCC.has(nationality) && r() < 0.5 ? "idDocument.nationalIdentityCard" : "idDocument.passport") : "";
      const row = {
        Timestamp: timeOn(ARRIVAL_HOURS),
        CheckInId: `HC-${dateKey.replace(/-/g, "")}-${i}`,
        GuestId: "",
        Confirmation: "",
        Method: kiosk ? "Passport self check-in (lobby avatar)" : "Front desk",
        DocumentType: docType,
        IssuingCountry: kiosk ? nationality : "",
        Nationality: nationality,
        Confidence: kiosk ? round(reason.startsWith("Photo") ? span(r, 0.55, 0.75) : span(r, 0.94, 0.995), 3) : null,
        Result: referred ? "referred" : "checked_in",
        Reason: reason,
        RoomNumber: referred ? "" : roomOf(r, roomType),
        RoomType: roomType,
        Tier: weighted(r, TIERS),
        DurationSec: Math.round(kiosk ? span(r, ...(referred ? [60, 140] : [38, 95])) : span(r, 240, 540)),
        Checks: kiosk ? { documentRead: !reason.startsWith("Photo"), nameMatches: !reason.startsWith("Name"), notExpired: !reason.startsWith("Passport"), arrivingToday: !reason.startsWith("No booking"), adult: true } : null,
        Model: kiosk ? "prebuilt-idDocument" : "",
        Source: "history",
      };
      checkIns.push(row);
      yield* out("CheckIns", row);
    }

    // ---- the day's KPIs ----
    const weekend = [4, 5].includes(date.getUTCDay()) ? 60 : 0;
    // In line with the reservation ledger's rate mix (about QAR 1,750 a night in season).
    const adr = round(1_700 + 350 * (occ - 0.75) + weekend - 80 * Math.min(1, xNoon / 90) + 40 * wobble("h-adr", xNoon / 3));
    const staffHours = round((staffMinutes + conversationCount * MINUTES_PER_CONVERSATION + selfCheckIns * MINUTES_PER_SELF_CHECK_IN) / 60, 1);
    const kpi = {
      Date: `${dateKey}T00:00:00Z`,
      OccupancyPct: round(occ * 100, 1),
      RoomsSold: roomsSold,
      AdrQar: adr,
      RevParQar: round((adr * roomsSold) / TOTAL_ROOMS),
      RoomRevenueQar: round(adr * roomsSold),
      Arrivals: arrivals,
      Departures: departures,
      AiMissions: missionRows.filter((m) => m.Status === "completed").length,
      AiConversations: conversationCount,
      CallMinutes: round(callMinutes),
      Messages: messageCount,
      SelfCheckIns: selfCheckIns,
      StaffHoursReturned: staffHours,
      PositiveSentimentPct: conversationCount ? round((positive / conversationCount) * 100, 1) : null,
      EnergyKwh: round(loadKwh),
      SolarKwh: round(solarKwh),
      GridCostQar: round(gridKwh * TARIFF_QAR),
      Co2Kg: round(gridKwh * GRID_KG_CO2),
      Detections: detectionsOpened,
      WorkOrders: workOrders,
      Source: "history",
    };
    onDay(kpi);
    yield* out("DailyKpis", kpi);
    // The business tables, from the same day's figures (their own seeded streams).
    const context = { k, dateKey, xNoon, a, occ, roomsSold, adr, roomRevenue: kpi.RoomRevenueQar, arrivals, departures, selfCheckIns, missions: missionRows, facility: facilityToday, talks, messages, checkIns };
    for (const [table, row] of business.day(context)) yield [table, csvLine(table, row)];
  }
  for (const [table, row] of business.finish()) yield [table, csvLine(table, row)];
}
