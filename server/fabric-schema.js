// The hotel's tables in Microsoft Fabric (Eventhouse "HotelOps", Real-Time Intelligence). The app streams rows in CSV in
// this column order; scripts/fabric-setup.js creates the tables and the timeline functions from the same definitions.
//
// Every table has a Source column: "live" rows are streamed by the app as things happen, "history" rows are the 90 days
// before the demo day (scripts/fabric-backfill.js). Like the demo bookings, the history moves forward every day: the
// Hotel*() functions shift it so it always ends yesterday, and add today's live rows.
//
// Columns marked ADDED came later (appended after Source): the app streams them only once the Eventhouse has them
// (scripts/fabric-setup.js adds them), so an Eventhouse that was set up before keeps working.
const ADDED = true;
// The Dynamics 365 record a mission is: its case (number and ID), the guest's booking reference and the case's queue.
const CRM_KEYS = [
  ["CaseNumber", "string", ADDED],
  ["CaseId", "string", ADDED],
  ["BookingRef", "string", ADDED],
  ["Queue", "string", ADDED],
];

export const TABLES = {
  Telemetry: {
    doc: "IoT telemetry from the hotel's plant: one row per asset metric (every 30 seconds live, every 5 minutes in the history)",
    time: "Timestamp",
    columns: [
      ["Timestamp", "datetime"],
      ["AssetId", "string"],
      ["Asset", "string"],
      ["Kind", "string"],
      ["Zone", "string"],
      ["SystemName", "string"],
      ["Metric", "string"],
      ["Label", "string"],
      ["Value", "real"],
      ["Unit", "string"],
      ["State", "string"],
      ["Source", "string"],
    ],
  },
  PlantState: {
    doc: "The whole plant at a glance: weather, occupancy, energy, water, fuel and Wi-Fi",
    time: "Timestamp",
    columns: [
      ["Timestamp", "datetime"],
      ["OutdoorC", "real"],
      ["CoolingLoadPct", "real"],
      ["OccupancyPct", "real"],
      ["LoadKw", "real"],
      ["SolarKw", "real"],
      ["GridKw", "real"],
      ["ChillerKw", "real"],
      ["EvKw", "real"],
      ["WaterFlowM3h", "real"],
      ["DieselLitres", "real"],
      ["AutonomyH", "real"],
      ["WifiClients", "real"],
      ["CostQarPerHour", "real"],
      ["Co2KgPerHour", "real"],
      ["OpenDetections", "int"],
      ["Source", "string"],
    ],
  },
  Detections: {
    doc: "The AI's detections over the telemetry (predictive maintenance, resilience, water, energy, comfort) and their state",
    time: "Timestamp",
    columns: [
      ["Timestamp", "datetime"],
      ["DetectionId", "string"],
      ["AssetId", "string"],
      ["Category", "string"],
      ["Severity", "string"],
      ["State", "string"],
      ["Title", "string"],
      ["Confidence", "real"],
      ["ValueQar", "real"],
      ["MissionId", "string"],
      ["Agent", "string"],
      ["Source", "string"],
    ],
  },
  MissionEvents: {
    doc: "Every step of the multi-agent missions as it happens",
    time: "Timestamp",
    columns: [
      ["Timestamp", "datetime"],
      ["MissionId", "string"],
      ["Type", "string"],
      ["Label", "string"],
      ["Lead", "string"],
      ["Trigger", "string"],
      ["Status", "string"],
      ["StatusText", "string"],
      ["Step", "string"],
      ["StepTitle", "string"],
      ["StepStatus", "string"],
      ["Actor", "string"],
      ["GuestId", "string"],
      ["Source", "string"],
      ...CRM_KEYS,
    ],
  },
  Missions: {
    doc: "Finished multi-agent missions: who led them, how long they took and the staff time they returned",
    time: "Timestamp",
    columns: [
      ["Timestamp", "datetime"],
      ["MissionId", "string"],
      ["Type", "string"],
      ["Label", "string"],
      ["Title", "string"],
      ["Lead", "string"],
      ["Trigger", "string"],
      ["Status", "string"],
      ["StartedAt", "datetime"],
      ["DurationMin", "real"],
      ["Steps", "int"],
      ["Calls", "int"],
      ["Emails", "int"],
      ["Agents", "dynamic"],
      ["GuestId", "string"],
      ["GuestTier", "string"],
      ["StaffMinutes", "real"],
      ["Source", "string"],
      ...CRM_KEYS,
    ],
  },
  Conversations: {
    doc: "Conversations the AI agents had (phone, walk-up avatar, agent calls): length, outcome and sentiment, without transcripts",
    time: "Timestamp",
    columns: [
      ["Timestamp", "datetime"],
      ["ConversationId", "string"],
      ["Channel", "string"],
      ["Purpose", "string"],
      ["AgentKey", "string"],
      ["Agent", "string"],
      ["GuestId", "string"],
      ["GuestTier", "string"],
      ["Language", "string"],
      ["DurationSec", "real"],
      ["Turns", "int"],
      ["Actions", "int"],
      ["CrmWrites", "int"],
      ["Handoffs", "int"],
      ["Outcome", "string"],
      ["Sentiment", "string"],
      ["Topics", "dynamic"],
      ["AiGuest", "bool"],
      ["Source", "string"],
    ],
  },
  Messages: {
    doc: "Emails, WhatsApp and SMS messages sent and received by the AI agents (metadata only, no message text)",
    time: "Timestamp",
    columns: [
      ["Timestamp", "datetime"],
      ["MessageId", "string"],
      ["Channel", "string"],
      ["Direction", "string"],
      ["Kind", "string"],
      ["AgentKey", "string"],
      ["GuestId", "string"],
      ["Status", "string"],
      ["Source", "string"],
    ],
  },
  CheckIns: {
    doc: "Check-ins: passport self check-in at the lobby avatar (Azure Document Intelligence) and at the front desk. No document images or numbers are stored",
    time: "Timestamp",
    columns: [
      ["Timestamp", "datetime"],
      ["CheckInId", "string"],
      ["GuestId", "string"],
      ["Confirmation", "string"],
      ["Method", "string"],
      ["DocumentType", "string"],
      ["IssuingCountry", "string"],
      ["Nationality", "string"],
      ["Confidence", "real"],
      ["Result", "string"],
      ["Reason", "string"],
      ["RoomNumber", "string"],
      ["RoomType", "string"],
      ["Tier", "string"],
      ["DurationSec", "real"],
      ["Checks", "dynamic"],
      ["Model", "string"],
      ["Source", "string"],
    ],
  },
  Assets: {
    doc: "The plant asset registry (from Azure SQL concierge-designer)",
    time: "Timestamp",
    columns: [
      ["Timestamp", "datetime"],
      ["AssetId", "string"],
      ["Name", "string"],
      ["Kind", "string"],
      ["Zone", "string"],
      ["SystemName", "string"],
      ["Spec", "string"],
      ["Sensors", "int"],
      ["Registry", "string"],
      ["Source", "string"],
    ],
  },
  DailyKpis: {
    doc: "One row per hotel day: occupancy and revenue, the AI workforce, guest sentiment, energy and maintenance",
    time: "Date",
    columns: [
      ["Date", "datetime"],
      ["OccupancyPct", "real"],
      ["RoomsSold", "int"],
      ["AdrQar", "real"],
      ["RevParQar", "real"],
      ["RoomRevenueQar", "real"],
      ["Arrivals", "int"],
      ["Departures", "int"],
      ["AiMissions", "int"],
      ["AiConversations", "int"],
      ["CallMinutes", "real"],
      ["Messages", "int"],
      ["SelfCheckIns", "int"],
      ["StaffHoursReturned", "real"],
      ["PositiveSentimentPct", "real"],
      ["EnergyKwh", "real"],
      ["SolarKwh", "real"],
      ["GridCostQar", "real"],
      ["Co2Kg", "real"],
      ["Detections", "int"],
      ["WorkOrders", "int"],
      ["Source", "string"],
    ],
  },
  FleetHealth: {
    doc: "Predictive maintenance: every asset's health, remaining useful life and failure probability from the AI's trend models (every 5 minutes live, daily in the history)",
    time: "Timestamp",
    columns: [
      ["Timestamp", "datetime"],
      ["AssetId", "string"],
      ["Asset", "string"],
      ["Class", "string"],
      ["Zone", "string"],
      ["SystemName", "string"],
      ["Metric", "string"],
      ["Value", "real"],
      ["Unit", "string"],
      ["Health", "real"],
      ["RulDays", "real"],
      ["FailureProb", "real"],
      ["TrendPerDay", "real"],
      ["State", "string"],
      ["Source", "string"],
    ],
  },
  Decisions: {
    doc: "Autonomous operations: every signal the agents acted on, how (on their own, after approval, or notify only), why, and the mission it started",
    time: "Timestamp",
    columns: [
      ["Timestamp", "datetime"],
      ["DecisionId", "string"],
      ["SignalId", "string"],
      ["SignalKind", "string"],
      ["Category", "string"],
      ["AssetId", "string"],
      ["GuestId", "string"],
      ["Title", "string"],
      ["Mode", "string"],
      ["Policy", "string"],
      ["Agent", "string"],
      ["MissionId", "string"],
      ["Confidence", "real"],
      ["ValueQar", "real"],
      ["CostQar", "real"],
      ["Reason", "string"],
      ["Source", "string"],
    ],
  },
  ValueEvents: {
    doc: "The value ledger: revenue generated and protected, costs avoided, energy saved, staff time returned and the AI's own cost, one row per event",
    time: "Timestamp",
    columns: [
      ["Timestamp", "datetime"],
      ["EventId", "string"],
      ["Category", "string"],
      ["Kind", "string"],
      ["Label", "string"],
      ["AmountQar", "real"],
      ["MissionId", "string"],
      ["Agent", "string"],
      ["GuestId", "string"],
      ["Source", "string"],
    ],
  },
  Bookings: {
    doc: "Every change to a guest's booking as it happens (created, updated, checked in, checked out, upgraded, extended, extras sold, no-show, cancelled)",
    time: "Timestamp",
    columns: [
      ["Timestamp", "datetime"],
      ["BookingRef", "string"],
      ["GuestId", "string"],
      ["Event", "string"],
      ["Status", "string"],
      ["RoomType", "string"],
      ["RoomNumber", "string"],
      ["CheckIn", "datetime"],
      ["CheckOut", "datetime"],
      ["Nights", "int"],
      ["Adults", "int"],
      ["Children", "int"],
      ["Channel", "string"],
      ["RatePlan", "string"],
      ["NightlyRateQar", "real"],
      ["TotalQar", "real"],
      ["ExtrasQar", "real"],
      ["Tier", "string"],
      ["Nationality", "string"],
      ["Source", "string"],
    ],
  },
  IntegrationEvents: {
    doc: "Every call the agents make to Dynamics 365 and the other services they keep in sync: what, where, how long and whether it worked",
    time: "Timestamp",
    columns: [
      ["Timestamp", "datetime"],
      ["Service", "string"],
      ["Operation", "string"],
      ["Ok", "bool"],
      ["Status", "int"],
      ["DurationMs", "real"],
      ["Error", "string"],
      ["Source", "string"],
    ],
  },
  FolioPostings: {
    doc: "Guest folio postings: room nights (the night audit, by room type and booking channel), food and beverage, spa, transfers, events, late check-out and no-show charges, and the payments that settled them. Postings = how many postings the row stands for",
    time: "Timestamp",
    columns: [
      ["Timestamp", "datetime"],
      ["PostingId", "string"],
      ["Kind", "string"],
      ["Category", "string"],
      ["Outlet", "string"],
      ["Method", "string"],
      ["Postings", "int"],
      ["AmountQar", "real"],
      ["PostedBy", "string"],
      ["Agent", "string"],
      ["MissionId", "string"],
      ["BookingRef", "string"],
      ["GuestId", "string"],
      ["RoomType", "string"],
      ["Channel", "string"],
      ["Source", "string"],
    ],
  },
  Procurement: {
    doc: "Purchase orders and supplier invoices: what was bought from whom, how it was approved (by policy, by contract or by the Finance Manager), who handled it, how each invoice matched its order and how long it took",
    time: "Timestamp",
    columns: [
      ["Timestamp", "datetime"],
      ["DocumentId", "string"],
      ["Kind", "string"],
      ["PoNumber", "string"],
      ["InvoiceNumber", "string"],
      ["Supplier", "string"],
      ["Category", "string"],
      ["AmountQar", "real"],
      ["Status", "string"],
      ["Approval", "string"],
      ["HandledBy", "string"],
      ["Agent", "string"],
      ["MissionId", "string"],
      ["MatchResult", "string"],
      ["CycleHours", "real"],
      ["Source", "string"],
    ],
  },
  GuestFeedback: {
    doc: "Guest satisfaction after each stay: CSAT (1-5) and NPS (0-10) from the post-stay survey, by survey channel, booking channel, nationality, room type and loyalty tier, the themes the AI read in the comments and whether a detractor was recovered",
    time: "Timestamp",
    columns: [
      ["Timestamp", "datetime"],
      ["FeedbackId", "string"],
      ["BookingRef", "string"],
      ["GuestId", "string"],
      ["SurveyChannel", "string"],
      ["BookingChannel", "string"],
      ["Nationality", "string"],
      ["RoomType", "string"],
      ["Tier", "string"],
      ["Nights", "int"],
      ["Csat", "int"],
      ["Nps", "int"],
      ["NpsGroup", "string"],
      ["Sentiment", "string"],
      ["Themes", "dynamic"],
      ["Recovered", "bool"],
      ["MissionId", "string"],
      ["Source", "string"],
    ],
  },
  Housekeeping: {
    doc: "Housekeeping room by room: departure cleans (with the inspection and the minutes from check-out to the room being ready again), stay-over services, turndowns and guest requests, who did them and whether the AI put the room first",
    time: "Timestamp",
    columns: [
      ["Timestamp", "datetime"],
      ["TaskId", "string"],
      ["TaskType", "string"],
      ["RoomNumber", "string"],
      ["RoomType", "string"],
      ["Floor", "int"],
      ["Attendant", "string"],
      ["Priority", "string"],
      ["Trigger", "string"],
      ["StartedAt", "datetime"],
      ["DurationMin", "real"],
      ["TurnaroundMin", "real"],
      ["Inspection", "string"],
      ["BookingRef", "string"],
      ["MissionId", "string"],
      ["Source", "string"],
    ],
  },
  Workforce: {
    doc: "Shifts by department: staff planned and present, absences and how they were covered (a standby colleague the HR agent found, overtime, an agency worker or not at all), hours worked, overtime and the staff hours the AI agents returned (the value rules' minutes)",
    time: "Timestamp",
    columns: [
      ["Timestamp", "datetime"],
      ["Department", "string"],
      ["Shift", "string"],
      ["Planned", "int"],
      ["Present", "int"],
      ["Absent", "int"],
      ["CoveredStandby", "int"],
      ["CoveredOvertime", "int"],
      ["CoveredAgency", "int"],
      ["Uncovered", "int"],
      ["HoursWorked", "real"],
      ["OvertimeHours", "real"],
      ["AiHoursReturned", "real"],
      ["MissionId", "string"],
      ["Source", "string"],
    ],
  },
  AiUsage: {
    doc: "The AI models at work, hour by hour: requests, tokens, audio minutes, latency, errors and throttling per service and model, and the cost by the value rules (chat per conversation or mission, voice per call minute)",
    time: "Timestamp",
    columns: [
      ["Timestamp", "datetime"],
      ["Service", "string"],
      ["Model", "string"],
      ["Requests", "int"],
      ["TokensIn", "real"],
      ["TokensOut", "real"],
      ["AudioMinutes", "real"],
      ["Errors", "int"],
      ["Throttled", "int"],
      ["LatencyP50Ms", "real"],
      ["LatencyP95Ms", "real"],
      ["CostQar", "real"],
      ["Source", "string"],
    ],
  },
};

/** The tables added for the reports (scripts/fabric-setup.js and scripts/fabric-backfill.js take them with --tables). */
export const BUSINESS_TABLES = ["FolioPostings", "Procurement", "GuestFeedback", "Housekeeping", "Workforce", "AiUsage"];
/** Tables that only had live rows until their history was generated: their history loads beside the live rows. */
export const LIVE_ONLY_TABLES = ["Bookings", "IntegrationEvents", "Decisions"];

/** The hotel's day starts at midnight in Doha (UTC+3, no daylight saving). */
export const HOTEL_UTC_OFFSET_H = 3;

/** Moves the history forward: generated for the hotel day `anchorDay` (YYYY-MM-DD), it then always ends yesterday. */
export function historyShiftCommand(anchorDay) {
  const anchorUtc = new Date(Date.parse(`${anchorDay}T00:00:00Z`) - HOTEL_UTC_OFFSET_H * 3_600_000).toISOString();
  return `.create-or-alter function with (folder="Timeline", docstring="How far the 90-day history moves forward so it always ends yesterday (it was generated for the hotel day ${anchorDay})") HistoryShift() { HotelDayStart() - datetime(${anchorUtc}) }`;
}

/** Timeline functions: the history shifted to end yesterday, plus today's live rows. */
export const TIMELINE = {
  HotelTelemetry: "Telemetry",
  HotelPlant: "PlantState",
  HotelDetections: "Detections",
  HotelMissions: "Missions",
  HotelMissionEvents: "MissionEvents",
  HotelConversations: "Conversations",
  HotelMessages: "Messages",
  HotelCheckIns: "CheckIns",
  HotelKpis: "DailyKpis",
  HotelFleet: "FleetHealth",
  HotelDecisions: "Decisions",
  HotelValue: "ValueEvents",
  HotelBookings: "Bookings",
  HotelIntegration: "IntegrationEvents",
  HotelPostings: "FolioPostings",
  HotelProcurement: "Procurement",
  HotelFeedback: "GuestFeedback",
  HotelHousekeeping: "Housekeeping",
  HotelWorkforce: "Workforce",
  HotelAiUsage: "AiUsage",
};

/** One CSV field (RFC 4180): dates as ISO 8601, dynamic values as JSON, empty for null. */
function field(value, type) {
  if (value === null || value === undefined || (typeof value === "number" && !Number.isFinite(value))) return "";
  let text;
  if (type === "datetime") text = value instanceof Date ? value.toISOString() : String(value);
  else if (type === "dynamic") text = JSON.stringify(value);
  else if (type === "bool") text = value ? "true" : "false";
  else if (type === "int") text = String(Math.round(Number(value)));
  else if (type === "real") text = String(Number(value));
  else text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Tables other editions add (server/fabric-telecom.js registers QNBN's), so the client streams their rows too. */
export const EXTRA_TABLES = {};
export function registerTables(tables) {
  Object.assign(EXTRA_TABLES, tables);
}
/** A table's definition, in any edition's schema. */
export const schemaOf = (table) => TABLES[table] ?? EXTRA_TABLES[table] ?? null;

/**
 * A row object (keys = column names) as one CSV line in the table's column order, or in `names` order (the columns the
 * Eventhouse table has); without `names`, columns added later are left out.
 */
export function csvLine(table, row, names = null) {
  const def = schemaOf(table);
  const columns = names ? names.map((name) => def.columns.find(([n]) => n === name) ?? [name, "string"]) : def.columns.filter(([, , added]) => !added);
  return columns.map(([name, type]) => field(row[name], type)).join(",");
}
