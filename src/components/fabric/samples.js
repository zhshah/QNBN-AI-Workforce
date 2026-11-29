// Starter queries for the Fabric tab's KQL editor (read-only; the server caps every result at 2,000 rows).
// The Telecommunications edition's Eventhouse (NetworkOps) has QNBN's network functions, Net*(), beside the agents' own.
const lines = (...l) => l.join("\n");
const TELECOM_QUERIES = [
  {
    id: "tickets",
    label: "Tickets and SLA breaches by priority",
    kql: lines("NetTickets()", "| summarize arg_max(Timestamp, *) by TicketId", "| where OpenedAt >= NetDayStart() - 30d", "| summarize Tickets = count(), Breaches = countif(Breach), CreditsQar = round(sum(CreditQar), 0) by Priority", "| order by Priority asc"),
  },
  {
    id: "r6",
    label: "Faults fixed within 24 hours, by month",
    kql: lines("NetTickets()", "| summarize arg_max(Timestamp, *) by TicketId", '| where Status == "resolved" and Outage and RestoredAt >= NetDayStart() - 90d', "| summarize Faults = count(), Under24hPct = round(100.0 * countif(FrtHours < 24) / count(), 1) by Month = startofmonth(RestoredAt + 3h)"),
  },
  {
    id: "orders",
    label: "Orders on time by product",
    kql: lines("NetOrders()", "| summarize arg_max(Timestamp, *) by OrderId", '| where Status == "completed" and RfsAt >= NetDayStart() - 90d', "| summarize Orders = count(), OnTimePct = round(100.0 * countif(OnTime) / count(), 1), AvgSupplyDays = round(avg(SupplyDays), 1) by Product"),
  },
  {
    id: "fibre",
    label: "Fibre loss: the worst segments this week",
    kql: lines("NetTelemetry()", "| where Timestamp >= NetDayStart() - 7d", "| summarize AvgDeltaDb = round(avg(DeltaDb), 2), MaxDeltaDb = round(max(DeltaDb), 2) by Segment", "| top 10 by MaxDeltaDb desc"),
  },
  {
    id: "incidents",
    label: "Major incidents and their cost",
    kql: lines("NetIncidents()", "| summarize arg_max(Timestamp, *) by IncidentId", "| project IncidentId, Title, Cause, OpenedAt, DurationH, ServicesDown, Clients, CreditsQar, RecoveryQar", "| order by OpenedAt desc"),
  },
  {
    id: "missions",
    label: "The AI agents' missions this week",
    kql: lines("HotelMissions()", "| where Timestamp >= HotelDayStart() - 7d", '| summarize Missions = count(), Completed = countif(Status == "completed") by Type', "| order by Missions desc"),
  },
  {
    id: "restore",
    label: "Where the restoration minutes go (90 days)",
    kql: lines("NetRestoreTimeline()", "| summarize arg_max(Timestamp, *) by IncidentId, Stage", '| where Stage !in ("detected", "rfo") and EndedAt >= NetDayStart() - 90d', "| summarize Minutes = round(sum(Minutes), 0), Average = round(avg(Minutes), 0), Target = round(avg(TargetMin), 0), Late = countif(Late), Seq = min(Seq) by Stage = StageLabel", "| order by Seq asc", "| project-away Seq"),
  },
  {
    id: "capacity",
    label: "Cables running out of fibre",
    kql: lines("NetCapacityDaily()", "| summarize arg_max(Timestamp, *) by Segment", "| where isnotnull(MonthsToExhaustion)", "| project Segment, Route, Fibres, Committed, Spare, UtilisationPct, MonthsToExhaustion, ExhaustionAt", "| order by MonthsToExhaustion asc"),
  },
  {
    id: "anomalies",
    label: "Fibre anomalies this week (series_decompose_anomalies)",
    kql: lines("NetTelemetry()", "| where Timestamp >= NetDayStart() - 7d", "| make-series Loss = avg(DeltaDb) default = 0.0 on Timestamp from NetDayStart() - 7d to NetDayStart() step 1h by Segment", '| extend (Flag, Score, Baseline) = series_decompose_anomalies(Loss, 2.5, 0, "avg")', "| project Segment, Timestamp, Loss, Flag", "| mv-expand Timestamp to typeof(datetime), Loss to typeof(double), Flag to typeof(int)", "| where Flag == 1", "| summarize AnomalousHours = count(), WorstDb = round(max(Loss), 2) by Segment", "| order by AnomalousHours desc"),
  },
  {
    id: "client-health",
    label: "Clients at risk and the revenue at stake",
    kql: lines("NetClientHealthDaily()", "| summarize arg_max(Timestamp, *) by ClientId", '| where Tier != "healthy"', "| project Client, Score, Tier = TierLabel, TopDriver, ArrQar, RevenueAtRiskQar, RenewalDays", "| order by RevenueAtRiskQar desc"),
  },
];
export const sampleQueries = (edition) => (edition === "telecom" ? TELECOM_QUERIES : SAMPLE_QUERIES);

export const SAMPLE_QUERIES = [
  {
    id: "revenue",
    label: "Revenue by day",
    kql: ["HotelPostings()", '| where Timestamp > HotelDayStart() - 30d and Kind == "charge"', "| summarize Revenue = sum(AmountQar) by Day = bin(Timestamp + 3h, 1d)", "| order by Day asc"].join("\n"),
  },
  {
    id: "nps",
    label: "NPS by nationality",
    kql: ["HotelFeedback()", "| where Timestamp > HotelDayStart() - 90d", "| summarize Responses = count(), CSAT = round(avg(Csat), 2), NPS = round(100.0 * (countif(Nps >= 9) - countif(Nps <= 6)) / count(), 0) by Nationality", "| where Responses >= 20", "| order by NPS asc"].join("\n"),
  },
  {
    id: "missions",
    label: "Missions this week",
    kql: ["HotelMissions()", "| where Timestamp >= HotelDayStart() - 7d", "| summarize Missions = count(), Completed = countif(Status == \"completed\") by Type", "| order by Missions desc"].join("\n"),
  },
  {
    id: "hours",
    label: "Busiest hours",
    kql: ["HotelConversations()", '| where Timestamp > HotelDayStart() - 30d and Channel != "agent"', "| summarize Conversations = count() by Hour = hourofday(Timestamp + 3h)", "| order by Hour asc"].join("\n"),
  },
  {
    id: "turnaround",
    label: "Room turnaround by floor",
    kql: ["HotelHousekeeping()", '| where Timestamp > HotelDayStart() - 30d and TaskType == "Departure clean"', "| summarize Rooms = count(), Turnaround = round(avg(TurnaroundMin), 1) by Floor", "| order by Floor asc"].join("\n"),
  },
  {
    id: "ai-cost",
    label: "AI cost by service",
    kql: ["HotelAiUsage()", "| where Timestamp > HotelDayStart() - 30d", "| summarize Requests = sum(Requests), CostQar = round(sum(CostQar), 0) by Service", "| order by CostQar desc"].join("\n"),
  },
];
