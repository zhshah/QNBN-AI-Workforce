// The Fabric tab's reports for the Telecommunications edition: QNBN's network operations from its own KQL database
// (NetworkOps) through the Net*() timeline functions (the history moved to end yesterday, then today's live rows). Same
// shapes as the hotel's catalogue (server/fabric-reports.js), which serves these while the app reads NetworkOps.
const tile = (key, label, format, more = {}) => ({ key, label, format, prev: `${key}_prev`, better: "up", ...more });
const V = (id, title, type, kql, more = {}) => ({ id, title, type, kql, ...more });
const pair = (name, t, agg, where = "") => `${name} = toscalar(${t} | where Cur${where ? ` and ${where}` : ""} | summarize V = ${agg}), ${name}_prev = toscalar(${t} | where not(Cur)${where ? ` and ${where}` : ""} | summarize V = ${agg})`;
const TICKETS = "NetTickets() | summarize arg_max(Timestamp, *) by TicketId";
const ORDERS = "NetOrders() | summarize arg_max(Timestamp, *) by OrderId";
const INCIDENTS = "NetIncidents() | summarize arg_max(Timestamp, *) by IncidentId";
const T_PERIOD = `${TICKETS} | where OpenedAt >= _start and OpenedAt < _end`;
const T_PREV = `${TICKETS} | where OpenedAt >= _prevStart and OpenedAt < _end | extend Cur = OpenedAt >= _start`;
const R_PREV = `${TICKETS} | where Outage and Status == "resolved" and RestoredAt >= _prevStart and RestoredAt < _end | extend Cur = RestoredAt >= _start`;
const I_PREV = `${INCIDENTS} | where OpenedAt >= _prevStart and OpenedAt < _end | extend Cur = OpenedAt >= _start`;
const O_DONE_PREV = `${ORDERS} | where Status == "completed" and RfsAt >= _prevStart and RfsAt < _end | extend Cur = RfsAt >= _start`;
const O_DONE = `${ORDERS} | where Status == "completed" and RfsAt >= _start and RfsAt < _end`;
const DAY = (col = "Timestamp") => `bin(${col} + 3h, _grain)`;

// The NOC, planning and executive tables (server/fabric-telecom-noc.js) hold one snapshot a day of every cable, circuit,
// client and GBI segment: "now" is each one's latest row (today's while the app streams, else yesterday morning's), "then"
// its latest before the period began, and a trend takes each one's last snapshot in every day (or week) of the period.
const LATEST = (fn, key) => `${fn}() | summarize arg_max(Timestamp, *) by ${key}`;
const BEFORE = (fn, key) => `${fn}() | where Timestamp < _start | summarize arg_max(Timestamp, *) by ${key}`;
const DAILY = (fn, key) => `${fn}()\n| where Timestamp >= _start and Timestamp < _end\n| summarize arg_max(Timestamp, *) by Day = ${DAY()}, ${key}`;
/** A tile pair from the `Today` and `Before` snapshots (now, and as the period began). */
const snap = (name, agg, where = "") => `${name} = toscalar(Today${where ? ` | where ${where}` : ""} | summarize V = ${agg}), ${name}_prev = toscalar(Before${where ? ` | where ${where}` : ""} | summarize V = ${agg})`;
const STAGES = "NetRestoreTimeline() | summarize arg_max(Timestamp, *) by IncidentId, Stage";
const HANDOVERS = "NetShiftHandovers() | summarize arg_max(Timestamp, *) by HandoverId";
// Open now: each finding's latest state; once today's live run has checked the findings (the daily snapshot), only the
// ones it still finds (a finding the records no longer show drops out, as on the revenue assurance page).
const OPEN_FINDINGS = `NetAssuranceFindings()
| summarize arg_max(Timestamp, *) by FindingId
| where Status in ("open", "in_recovery")
| where toscalar(NetAssuranceFindings() | where Source == "live" and Event == "checked" | count) == 0 or FindingId in (NetAssuranceFindings() | where Source == "live" | distinct FindingId)`;
// A finding closes when the morning's run no longer finds it (cleared) or finance recovers or dismisses it.
const CLOSED = 'Event in ("cleared", "recovered", "dismissed")';
const EXITS = 'dynamic(["S1", "S2", "S3", "T1"])';
const EXIT_NAMES = { S1: "Gulf Ring south (S1)", S2: "Gulf Ring north (S2)", S3: "North trunk (S3)", T1: "Abu Samra terrestrial (T1)" };
// The cable-cut runbook's stages, in order (server/noc/war-room.js planFor).
const CUT_STAGES = ["Acknowledged · P1 declared", "Located (OTDR)", "Crew dispatched", "Emergency dig permit", "On site", "Excavated", "Splicing", "Tested (OTDR)", "Restored"];
// Anomaly detection on the RFTS telemetry: each cable's hourly loss above its as-built baseline (and the DAS level) as a
// series, decomposed into baseline and residual; series_decompose_anomalies flags the hours that stand out (Tukey's fence
// on the residual, k = 2.5 for loss, 3 for DAS).
const LOSS_SERIES = (step = "1h") => `NetTelemetry()
| where Timestamp >= _start and Timestamp < _end
| make-series Loss = avg(DeltaDb) default = 0.0 on Timestamp from _start to _end step ${step} by Segment
| extend (Flag, Score, Baseline) = series_decompose_anomalies(Loss, 2.5, 0, "avg")`;
const LOSS_ANOMALIES = `${LOSS_SERIES()}
| mv-expand Timestamp to typeof(datetime), Loss to typeof(double), Flag to typeof(int), Score to typeof(double), Baseline to typeof(double)
| where Flag == 1`;
const DAS_ANOMALIES = `NetTelemetry()
| where Timestamp >= _start and Timestamp < _end and isnotnull(DasLevel)
| make-series Das = max(DasLevel) default = 0.0 on Timestamp from _start to _end step 1h by Segment
| extend (Flag, Score, Baseline) = series_decompose_anomalies(Das, 3.0, 0, "avg")
| project Segment, Timestamp, Das, Flag
| mv-expand Timestamp to typeof(datetime), Das to typeof(double), Flag to typeof(int)
| where Flag == 1`;
// The faults loss creeps up before (splice and water), reported in the period.
const SLOW_FAULTS = `${TICKETS}\n| where OpenedAt >= _start and OpenedAt < _end and Cause in ("Splice or closure failure", "Water ingress in a splice closure") and isnotempty(Segment)`;

export const TELECOM_GROUPS = [
  { id: "executive", label: "Executive", text: "The network on one page: faults, the SLA, incidents and delivery." },
  { id: "service", label: "Service assurance & SLA", text: "The regulator's quality of service, repair times, breaches and credits." },
  { id: "network", label: "Network & field", text: "Fibre health and its anomalies, major incidents and where the restoration minutes go, digging, field crews and shift handovers." },
  { id: "planning", label: "Planning & resilience", text: "Fibre capacity and when cables run out, shared-route risk and international capacity through GBI." },
  { id: "delivery", label: "Orders & delivery", text: "Orders from request to handover against the 10-day supply time." },
  { id: "commercial", label: "Clients & revenue", text: "Revenue by client, sector and product, client health and revenue assurance." },
  { id: "ai", label: "AI workforce", text: "What the agents did in the NOC and the value it created." },
];

export const TELECOM_REPORTS = [
  {
    id: "noc-brief",
    group: "executive",
    title: "NOC manager's brief",
    audience: "Duty NOC Manager",
    summary: "Faults reported, repaired inside the SLA and how fast, major incidents, credits and orders delivered, against the period before; the faults being fixed now.",
    icon: "activity",
    kpis: {
      kql: `let T = ${T_PREV};
let R = ${R_PREV};
let I = ${I_PREV};
let O = ${O_DONE_PREV};
print ${pair("Faults", "T", "count()")}, ${pair("WithinSla", "R", "100.0 * countif(not(Breach)) / count()")}, ${pair("Mttr", "R", "avg(FrtHours)")}, ${pair("Majors", "I", "count()")}, ${pair("Credits", "T", "sum(CreditQar)")}, ${pair("Delivered", "O", "count()")},
  OpenNow = toscalar(${TICKETS} | where Status == "open" | count)`,
      tiles: [tile("Faults", "Faults reported", "int", { better: "down" }), tile("WithinSla", "Repaired inside the SLA", "pct"), tile("Mttr", "Average repair time", "hours", { better: "down" }), tile("Majors", "Major incidents", "int", { better: "down" }), tile("Credits", "Service credits", "qar", { better: "down" }), tile("Delivered", "Orders delivered", "int"), tile("OpenNow", "Faults being fixed now", "int", { better: "down" })],
    },
    visuals: [
      V("faults-day", "Faults by day and priority", "stacked", `${T_PERIOD}\n| summarize Faults = count() by Day = ${DAY("OpenedAt")}, Priority\n| order by Day asc`, { x: "Day", long: { series: "Priority", value: "Faults" }, format: "int", order: ["P1", "P2", "P3", "P4"], span: 2 }),
      V("causes", "Why fibre failed", "bar", `${T_PERIOD}\n| summarize Faults = count() by Cause\n| order by Faults desc`, { x: "Cause", y: ["Faults"], format: "int", horizontal: true }),
      V("regions", "Faults by region", "donut", `${T_PERIOD}\n| summarize Faults = count() by Region\n| order by Faults desc`, { x: "Region", y: ["Faults"], format: "int" }),
      V("open", "Faults being fixed now", "table", `${TICKETS}\n| where Status == "open"\n| project Ticket = TicketId, Priority, Client, Cause, Detected = DetectedBy, Opened = OpenedAt, Due = FrtDueAt\n| order by Priority asc, Due asc`, { span: 2 }),
    ],
  },
  {
    id: "cra-qos",
    group: "service",
    title: "Quality of service for the CRA (R5 and R6)",
    audience: "Regulatory Affairs",
    summary: "The licence's service levels as the CRA's quarterly report counts them: faults repaired within 24 and 48 working hours, and ready-for-service connections supplied within 10 working days.",
    icon: "shield-check",
    kpis: {
      kql: `let R = ${R_PREV};
let S = ${ORDERS} | where Status == "completed" and ReadyForService and RfsAt >= _prevStart and RfsAt < _end | extend Cur = RfsAt >= _start;
print ${pair("R6", "R", "100.0 * countif(FrtHours < 24) / count()")}, ${pair("R6b", "R", "100.0 * countif(FrtHours < 48) / count()")}, ${pair("R5", "S", "100.0 * countif(SupplyDays <= 10) / count()")}, ${pair("Faults", "R", "count()")}, ${pair("Orders", "S", "count()")}, ${pair("Comp", "S", "sum(CompensationDays)")}`,
      tiles: [tile("R6", "Repaired within 24 working hours (R6 · target 90%)", "pct"), tile("R6b", "Repaired within 48 working hours (target 99%)", "pct"), tile("R5", "Supplied within 10 working days (R5 · target 95%)", "pct"), tile("Faults", "Faults repaired", "int"), tile("Orders", "Ready-for-service orders supplied", "int"), tile("Comp", "Free days owed for late supply", "int", { better: "down" })],
    },
    visuals: [
      V("r6-week", "Fault repair time by week (R6)", "line", `${TICKETS}\n| where Outage and Status == "resolved" and RestoredAt >= _start and RestoredAt < _end\n| summarize Within24 = round(100.0 * countif(FrtHours < 24) / count(), 1), Within48 = round(100.0 * countif(FrtHours < 48) / count(), 1) by Week = startofweek(RestoredAt + 3h)\n| extend Target = 90.0\n| order by Week asc`, { x: "Week", y: ["Within24", "Within48", "Target"], format: "pct", labels: { Within24: "Within 24 working hours", Within48: "Within 48 working hours", Target: "R6 target" } }),
      V("r5-week", "Supply time by week (R5)", "combo", `${ORDERS}\n| where Status == "completed" and ReadyForService and RfsAt >= _start and RfsAt < _end\n| summarize Orders = count(), OnTime = round(100.0 * countif(SupplyDays <= 10) / count(), 1) by Week = startofweek(RfsAt + 3h)\n| order by Week asc`, { x: "Week", bars: ["Orders"], lines: ["OnTime"], formats: { Orders: "int", OnTime: "pct" }, labels: { OnTime: "Within 10 working days" } }),
      V("frt-dist", "How long repairs took", "column", `${TICKETS}\n| where Outage and Status == "resolved" and RestoredAt >= _start and RestoredAt < _end\n| extend Band = case(FrtHours < 2, "1 · under 2 h", FrtHours < 4, "2 · 2-4 h", FrtHours < 8, "3 · 4-8 h", FrtHours < 12, "4 · 8-12 h", FrtHours < 24, "5 · 12-24 h", FrtHours < 48, "6 · 24-48 h", "7 · over 48 h")\n| summarize Faults = count() by Band\n| order by Band asc`, { x: "Band", y: ["Faults"], format: "int" }),
      V("late", "Orders supplied late", "table", `${O_DONE}\n| where not(OnTime)\n| project Order = OrderId, Client, Product, Ordered = OrderedAt, Supplied = RfsAt, Days = SupplyDays, Late = DelayDays, FreeDays = CompensationDays\n| order by Late desc`, { formats: { Days: "int", Late: "int", FreeDays: "int" } }),
    ],
  },
  {
    id: "sla-credits",
    group: "service",
    title: "SLA breaches and service credits",
    audience: "SLA & Commercial",
    summary: "Where the repair time ran past the client's SLA, the credits it cost (5% to 20% of the monthly charge) and which clients and profiles they fall on.",
    icon: "badge-percent",
    kpis: {
      kql: `let T = ${T_PREV};
print ${pair("Breaches", "T", "countif(Breach)")}, ${pair("Credits", "T", "sum(CreditQar)")}, ${pair("Clients", "T", "dcountif(ClientId, CreditQar > 0)")}, ${pair("Hours", "T", "avgif(FrtHours, Breach)")}`,
      tiles: [tile("Breaches", "SLA breaches", "int", { better: "down" }), tile("Credits", "Service credits", "qar", { better: "down" }), tile("Clients", "Clients credited", "int", { better: "down" }), tile("Hours", "Repair time when breached", "hours", { better: "down" })],
    },
    visuals: [
      V("by-client", "Credits by client", "bar", `${T_PERIOD}\n| where CreditQar > 0\n| summarize Credits = sum(CreditQar) by Client\n| top 12 by Credits`, { x: "Client", y: ["Credits"], format: "qar", horizontal: true }),
      V("by-profile", "Credits by SLA profile", "donut", `${T_PERIOD}\n| where CreditQar > 0\n| summarize Credits = sum(CreditQar) by SlaProfile`, { x: "SlaProfile", y: ["Credits"], format: "qar" }),
      V("by-week", "Credits by week", "column", `${T_PERIOD}\n| summarize Credits = sum(CreditQar) by Week = startofweek(OpenedAt + 3h)\n| order by Week asc`, { x: "Week", y: ["Credits"], format: "qar" }),
      V("breaches", "Every breach", "table", `${T_PERIOD}\n| where Breach\n| project Ticket = TicketId, Client, Priority, Profile = SlaProfile, Hours = FrtHours, Target = FrtTargetHours, Credit = CreditQar, Incident\n| order by Credit desc`, { formats: { Hours: "hours", Target: "hours", Credit: "qar" }, span: 2 }),
    ],
  },
  {
    id: "major-incidents",
    group: "network",
    title: "Major incidents and cost recovery",
    audience: "Head of Operations",
    summary: "Every cable cut that took many services down at once: how long, who was hit, the credits, and what was claimed back from the party that dug.",
    icon: "zap",
    kpis: {
      kql: `let I = ${I_PREV};
print ${pair("Majors", "I", "count()")}, ${pair("Down", "I", "sum(ServicesDown)")}, ${pair("Hours", "I", "avg(DurationH)")}, ${pair("Credits", "I", "sum(CreditsQar)")}, ${pair("Recovered", "I", "sum(RecoveryQar)")}, ${pair("Homes", "I", "sum(Homes)")}`,
      tiles: [tile("Majors", "Major incidents", "int", { better: "down" }), tile("Down", "Services down", "int", { better: "down" }), tile("Hours", "Average to restore", "hours", { better: "down" }), tile("Credits", "Service credits", "qar", { better: "down" }), tile("Recovered", "Claimed from the party at fault", "qar"), tile("Homes", "Homes affected", "int", { better: "down" })],
    },
    visuals: [
      V("list", "The incidents", "table", `${INCIDENTS}\n| where OpenedAt >= _start and OpenedAt < _end\n| project Incident = IncidentId, Title, Opened = OpenedAt, Hours = DurationH, Down = ServicesDown, Rerouted = ServicesRerouted, Clients, Credits = CreditsQar, Claimed = RecoveryQar\n| order by Opened desc`, { formats: { Hours: "hours", Down: "int", Rerouted: "int", Clients: "int", Credits: "qar", Claimed: "qar" }, span: 2 }),
      V("impact", "Services down and rerouted by incident", "stacked", `${INCIDENTS}\n| where OpenedAt >= _start and OpenedAt < _end\n| project Incident = IncidentId, Down = ServicesDown, Rerouted = ServicesRerouted\n| order by Incident asc`, { x: "Incident", y: ["Down", "Rerouted"], format: "int", labels: { Down: "Down", Rerouted: "On their diverse route" } }),
    ],
  },
  {
    id: "restore-stages",
    group: "network",
    title: "Where the minutes go: restoration time by stage",
    audience: "Duty NOC Manager",
    summary: "Every major incident's restoration stage by stage, as the war room runs QNBN's runbook from the RFTS alarm to the reason-for-outage report: the minutes each stage took against its target, who owned it, and where the hours went (the emergency dig permit, getting on site, the trench and the splicing).",
    icon: "timer",
    kpis: {
      kql: `let S = ${STAGES};
let I = S | where Stage == "restored" and EndedAt >= _prevStart and EndedAt < _end | project IncidentId, Cur = EndedAt >= _start;
let R = S
  | where Stage !in ("detected", "rfo")
  | join kind=inner I on IncidentId
  | summarize Minutes = sum(Minutes), OnSite = sumif(Minutes, Stage in ("acknowledged", "located", "dispatched", "permit", "onsite")), Permit = sumif(Minutes, Stage == "permit"), Trench = sumif(Minutes, Stage in ("excavated", "splicing")), Late = countif(Late) by IncidentId, Cur;
print ${pair("Incidents", "R", "count()")}, ${pair("Restore", "R", "avg(Minutes)")}, ${pair("OnSite", "R", "avg(OnSite)")}, ${pair("Permit", "R", "avg(Permit)")}, ${pair("Trench", "R", "100.0 * sum(Trench) / sum(Minutes)")}, ${pair("Late", "R", "sum(Late)")}`,
      tiles: [tile("Incidents", "Major incidents restored", "int", { better: "down" }), tile("Restore", "Detection to restoration (average)", "minutes", { better: "down" }), tile("OnSite", "Detection to the crew on site (average)", "minutes", { better: "down" }), tile("Permit", "Waiting for the emergency dig permit (average)", "minutes", { better: "down" }), tile("Trench", "Share of the time in the trench (excavating and splicing)", "pct", { better: "neutral" }), tile("Late", "Stages past their runbook target", "int", { better: "down" })],
    },
    visuals: [
      V("by-incident", "Minutes by stage, incident by incident", "stacked", `let Done = NetRestoreTimeline() | where Stage == "restored" and EndedAt >= _start and EndedAt < _end | distinct IncidentId;\n${STAGES}\n| where Stage !in ("detected", "rfo") and IncidentId in (Done)\n| project Incident = strcat(IncidentId, " · ", coalesce(Segment, Site)), Stage = StageLabel, Minutes = round(Minutes, 0), Seq\n| order by Incident asc, Seq asc`, { x: "Incident", long: { series: "Stage", value: "Minutes" }, format: "minutes", order: CUT_STAGES, span: 2 }),
      V("vs-target", "Average minutes by stage against the runbook's target", "bar", `${STAGES}\n| where Stage !in ("detected", "rfo") and EndedAt >= _start and EndedAt < _end\n| summarize Minutes = round(avg(Minutes), 0), Target = round(avg(TargetMin), 0), Seq = min(Seq) by Stage = StageLabel\n| order by Seq asc\n| project Stage, Minutes, Target`, { x: "Stage", y: ["Minutes", "Target"], format: "minutes", horizontal: true, labels: { Minutes: "Average", Target: "Runbook target" } }),
      V("share", "Where the minutes go", "donut", `${STAGES}\n| where Stage !in ("detected", "rfo") and EndedAt >= _start and EndedAt < _end\n| summarize Minutes = round(sum(Minutes), 0) by Stage = StageLabel\n| order by Minutes desc`, { x: "Stage", y: ["Minutes"], format: "minutes" }),
      V("restore", "Detection to restoration by incident, against P1's 4 hours", "column", `${STAGES}\n| where Stage !in ("detected", "rfo")\n| summarize Minutes = round(sum(Minutes), 0), Ended = max(EndedAt) by Incident = IncidentId\n| where Ended >= _start and Ended < _end\n| extend Target = 240.0\n| order by Ended asc\n| project Incident, Minutes, Target`, { x: "Incident", y: ["Minutes", "Target"], format: "minutes", labels: { Minutes: "Detection to restoration", Target: "P1 target (4 hours)" } }),
      V("late", "Stages that ran past their target", "table", `${STAGES}\n| where Late and EndedAt >= _start and EndedAt < _end\n| project Incident = IncidentId, Cable = coalesce(Segment, Site), Stage = StageLabel, Owner, Minutes = round(Minutes, 0), Target = TargetMin, Over = round(OverMin, 0), Ended = EndedAt\n| order by Over desc\n| take 30`, { formats: { Minutes: "minutes", Target: "minutes", Over: "minutes" }, labels: { Over: "Over target" }, span: 2 }),
    ],
  },
  {
    id: "fibre-health",
    group: "network",
    title: "Fibre health and predictive maintenance",
    audience: "NOC & Planning",
    summary: "What the remote fibre test system saw: cables whose loss crept up before they failed (fixed before they broke), breaks, and digging heard near the routes.",
    icon: "radar",
    kpis: {
      kql: `let tel = NetTelemetry() | where Timestamp >= _start and Timestamp < _end;
print Cables = toscalar(tel | summarize dcount(Segment)),
  Drifting = toscalar(tel | where State in ("drifting", "degraded") | summarize dcount(Segment)),
  DriftingNow = toscalar(NetTelemetry() | where Timestamp >= _end - 6h | where State in ("drifting", "degraded") | summarize dcount(Segment)),
  Breaks = toscalar(tel | where State == "break" | summarize dcount(strcat(Segment, "|", bin(Timestamp, 1d)))),
  Digging = toscalar(tel | where DasLevel > 40 | summarize dcount(Segment))`,
      tiles: [tile("Cables", "Cables monitored", "int"), tile("Drifting", "Cables whose loss crept up", "int", { better: "down" }), tile("DriftingNow", "Drifting in the last 6 hours", "int", { better: "down" }), tile("Breaks", "Cable breaks (cable-days)", "int", { better: "down" }), tile("Digging", "Cables with digging nearby", "int", { better: "down" })],
    },
    visuals: [
      V("drift", "Worst loss above baseline by cable (dB)", "bar", `NetTelemetry()\n| where Timestamp >= _start and Timestamp < _end and State in ("drifting", "degraded")\n| summarize Worst = round(max(DeltaDb), 2) by Cable = strcat(Segment, " · ", Route)\n| top 12 by Worst`, { x: "Cable", y: ["Worst"], format: "num2", horizontal: true, span: 2 }),
      V("drift-days", "Readings drifting or degraded by day", "stacked", `NetTelemetry()\n| where Timestamp >= _start and Timestamp < _end and State in ("drifting", "degraded", "break")\n| summarize Readings = count() by Day = ${DAY()}, State\n| order by Day asc`, { x: "Day", long: { series: "State", value: "Readings" }, format: "int", order: ["drifting", "degraded", "break"] }),
      V("das", "Digging heard near the cables (DAS)", "bar", `NetTelemetry()\n| where Timestamp >= _start and Timestamp < _end and DasLevel > 40\n| summarize Hours = round(count() / 4.0, 1) by Segment\n| top 10 by Hours`, { x: "Segment", y: ["Hours"], format: "num1", horizontal: true }),
      V("anomalies", "Hours the AI flagged as anomalous, by cable (series_decompose_anomalies)", "bar", `${LOSS_ANOMALIES}\n| summarize Hours = count() by Cable = Segment\n| top 10 by Hours`, { x: "Cable", y: ["Hours"], format: "int", horizontal: true }),
    ],
  },
  {
    id: "fibre-anomalies",
    group: "network",
    title: "Fibre anomalies: AI on the RFTS telemetry",
    audience: "NOC & Planning",
    summary: "Anomaly detection on every cable's optical loss and acoustic (DAS) level with series_decompose_anomalies: the hours that stood out from each cable's learned baseline (loss creeping up, breaks, digging), and the splice and water faults the loss warned of before anyone reported them.",
    icon: "brain",
    kpis: {
      kql: `let A = materialize(${LOSS_ANOMALIES});
let D = materialize(${DAS_ANOMALIES});
let F = materialize(${SLOW_FAULTS});
let W = F
  | join kind=inner (A | where Loss < 20 | project Segment, AnomalyAt = Timestamp) on Segment
  | where AnomalyAt < OpenedAt and AnomalyAt >= OpenedAt - 4d
  | summarize FirstAnomaly = min(AnomalyAt) by TicketId, OpenedAt;
print Cables = toscalar(A | summarize V = dcount(Segment)),
  Hours = toscalar(A | summarize V = count()),
  Breaks = toscalar(A | where Loss >= 20 | summarize V = dcount(strcat(Segment, "|", bin(Timestamp + 3h, 1d)))),
  Digging = toscalar(D | summarize V = dcount(strcat(Segment, "|", bin(Timestamp + 3h, 1d)))),
  Warned = toscalar(W | summarize V = count()),
  Faults = toscalar(F | summarize V = dcount(TicketId)),
  Lead = toscalar(W | summarize V = avg((OpenedAt - FirstAnomaly) / 1h))`,
      tiles: [tile("Cables", "Cables with anomalies", "int", { better: "down" }), tile("Hours", "Anomalous hours (loss)", "int", { better: "down" }), tile("Breaks", "Breaks detected (cable-days)", "int", { better: "down" }), tile("Digging", "Digging anomalies on DAS (cable-days)", "int", { better: "down" }), tile("Warned", "Splice and water faults flagged before the ticket", "int", { sub: "Faults", subLabel: "such faults in the period", subFormat: "int" }), tile("Lead", "Warning before the ticket (average)", "hours")],
    },
    visuals: [
      V("by-day", "Anomalies by day: loss rising, breaks and digging", "stacked", `let A = ${LOSS_ANOMALIES};\nlet D = ${DAS_ANOMALIES};\nunion (A | extend Kind = iff(Loss >= 20, "Fibre break", "Loss rising")), (D | extend Kind = "Digging heard (DAS)")\n| summarize Hours = count() by Day = ${DAY()}, Kind\n| order by Day asc`, { x: "Day", long: { series: "Kind", value: "Hours" }, format: "int", order: ["Loss rising", "Fibre break", "Digging heard (DAS)"], span: 2 }),
      V("cables", "Cables with the most anomalous hours", "bar", `${LOSS_ANOMALIES}\n| summarize Hours = count() by Cable = Segment\n| top 12 by Hours`, { x: "Cable", y: ["Hours"], format: "int", horizontal: true }),
      V("warning", "Early warning: the loss rose before the fault was reported", "table", `let A = ${LOSS_ANOMALIES};\n${SLOW_FAULTS}\n| join kind=inner (A | where Loss < 20 | project Segment, AnomalyAt = Timestamp, Loss) on Segment\n| where AnomalyAt < OpenedAt and AnomalyAt >= OpenedAt - 4d\n| summarize FirstAnomaly = min(AnomalyAt), Rise = round(max(Loss), 2) by Ticket = TicketId, Cable = Segment, Cause, Client, Opened = OpenedAt\n| extend Warning = round((Opened - FirstAnomaly) / 1h, 1)\n| order by Opened desc`, { formats: { Rise: "num2", Warning: "hours" }, labels: { FirstAnomaly: "First anomaly", Rise: "Loss above baseline (dB)", Warning: "Warning before the ticket" }, span: 2 }),
      V("top-cable", "The cable with the most anomalies: its loss against the baseline the AI learned", "line", `let S = materialize(${LOSS_SERIES("6h")});\nlet Top = toscalar(S | project Segment, Flag | mv-expand Flag to typeof(int) | where Flag == 1 | summarize N = count() by Segment | top 1 by N | project Segment);\nS\n| where Segment == Top\n| project Timestamp, Loss, Baseline\n| mv-expand Timestamp to typeof(datetime), Loss to typeof(double), Baseline to typeof(double)\n| project Timestamp, Loss = round(Loss, 3), Baseline = round(Baseline, 3)`, { x: "Timestamp", y: ["Loss", "Baseline"], format: "num2", labels: { Loss: "Loss above the as-built baseline (dB)", Baseline: "Baseline the AI learned (dB)" }, span: 2 }),
    ],
  },
  {
    id: "digging",
    group: "network",
    title: "Third-party digging and cuts",
    audience: "Wayleaves & Permits",
    summary: "Dig permits near QNBN's routes by authority and risk, the cuts excavation caused and the permits behind them.",
    icon: "construction",
    kpis: {
      kql: `let P = NetPermits() | where StartsAt < _end and EndsAt >= _start;
let T = ${T_PREV};
print Permits = toscalar(P | count), HighRisk = toscalar(P | where Risk >= 0.7 | count), Close = toscalar(P | where DistanceM < 10 | count), ${pair("Cuts", "T", "countif(Cause == 'Third-party excavation')")}`,
      tiles: [tile("Permits", "Dig permits near the routes", "int"), tile("HighRisk", "High-risk permits", "int", { better: "down" }), tile("Close", "Digging within 10 m", "int", { better: "down" }), tile("Cuts", "Cuts by third-party excavation", "int", { better: "down" })],
    },
    visuals: [
      V("authority", "Permits by authority", "donut", `NetPermits()\n| where StartsAt < _end and EndsAt >= _start\n| summarize Permits = count() by Authority\n| order by Permits desc`, { x: "Authority", y: ["Permits"], format: "int" }),
      V("regions", "Excavation cuts by region", "bar", `${T_PERIOD}\n| where Cause == "Third-party excavation"\n| summarize Cuts = count() by Region\n| order by Cuts desc`, { x: "Region", y: ["Cuts"], format: "int", horizontal: true }),
      V("risky", "The riskiest permits", "table", `NetPermits()\n| where StartsAt < _end and EndsAt >= _start\n| project Permit = PermitId, Holder, Project, Cable = Segment, Metres = DistanceM, Risk = round(Risk * 100, 0), Starts = StartsAt, Ends = EndsAt, Incident\n| order by Risk desc\n| take 25`, { formats: { Metres: "int", Risk: "pct" }, span: 2 }),
    ],
  },
  {
    id: "fibre-capacity",
    group: "planning",
    title: "Fibre capacity and exhaustion",
    audience: "Network Planning Manager",
    summary: "Every cable's fibres lit, reserved for the orders in flight and the operators' 5G plans, held for repairs and spare, day by day; the fullest cables, and when each runs out at the rate its services grew over the last 90 days.",
    icon: "gauge",
    kpis: {
      kql: `let Today = ${LATEST("NetCapacityDaily", "Segment")};
let Before = ${BEFORE("NetCapacityDaily", "Segment")};
print ${snap("Committed", "100.0 * sum(Committed) / sum(Fibres)")}, ${snap("Hot", "count()", "Hot")}, ${snap("Running", "count()", "isnotnull(MonthsToExhaustion) and MonthsToExhaustion <= 12")}, ${snap("First", "min(MonthsToExhaustion)", "isnotnull(MonthsToExhaustion)")}, ${snap("Spare", "sum(Spare)")}, ${snap("Reserved", "sum(Reserved)")}`,
      tiles: [tile("Committed", "Fibres committed across the network", "pct", { better: "neutral" }), tile("Hot", "Cables needing relief", "int", { better: "down" }), tile("Running", "Cables running out within 12 months", "int", { better: "down" }), tile("First", "Months until the first cable runs out", "num1"), tile("Spare", "Spare fibres after the repair reserve", "int"), tile("Reserved", "Fibres reserved for orders and 5G plans", "int", { better: "neutral" })],
    },
    visuals: [
      V("fibres", "The network's fibres by day: lit, reserved, held for repairs and spare", "stacked", `${DAILY("NetCapacityDaily", "Segment")}\n| summarize Lit = sum(Lit), Reserved = sum(Reserved), Held = sum(Held), Spare = sum(Spare) by Day\n| order by Day asc`, { x: "Day", y: ["Lit", "Reserved", "Held", "Spare"], format: "int", labels: { Reserved: "Reserved (orders and 5G plans)", Held: "Held for repairs" }, span: 2 }),
      V("fullest", "The fullest cables now", "bar", `${LATEST("NetCapacityDaily", "Segment")}\n| project Cable = strcat(Segment, " · ", Route), Committed = UtilisationPct\n| top 12 by Committed`, { x: "Cable", y: ["Committed"], format: "pct", horizontal: true }),
      V("trend", "Committed on the fullest cables, by day", "line", `let Fullest = ${LATEST("NetCapacityDaily", "Segment")} | top 6 by UtilisationPct | project Segment;\n${DAILY("NetCapacityDaily", "Segment")}\n| where Segment in (Fullest)\n| project Day, Segment, Committed = UtilisationPct\n| order by Day asc`, { x: "Day", long: { series: "Segment", value: "Committed" }, format: "pct" }),
      V("exhaustion", "Cables running out within three years", "table", `${LATEST("NetCapacityDaily", "Segment")}\n| where isnotnull(MonthsToExhaustion) and MonthsToExhaustion <= 36\n| project Cable = Segment, Route, Tier, Fibres, Committed, Spare, Utilisation = UtilisationPct, Months = MonthsToExhaustion, Growth = MonthlyNetAdds, Orders, Pipeline = PipelineQar, Why = Reason\n| order by Months asc`, { formats: { Fibres: "int", Committed: "int", Spare: "int", Utilisation: "pct", Months: "num1", Growth: "num1", Orders: "int", Pipeline: "qar" }, labels: { Months: "Months to exhaustion", Growth: "Fibres added a month", Pipeline: "Orders' first-year value" }, span: 2 }),
      V("tiers", "Spare fibres by tier", "donut", `${LATEST("NetCapacityDaily", "Segment")}\n| summarize Spare = sum(Spare) by Tier\n| order by Spare desc`, { x: "Tier", y: ["Spare"], format: "int" }),
    ],
  },
  {
    id: "shared-risk",
    group: "planning",
    title: "Shared-route risk",
    audience: "Chief Technology Officer",
    summary: "The shared-route (SRLG) audit of every circuit: where the protection shares a cable, a duct, a central office or the landing station with the main path, or there is no protection at all; the revenue on those circuits, the expected outage, and the cuts that took circuits down or onto their diverse route.",
    icon: "split",
    kpis: {
      kql: `let Today = ${LATEST("NetResilienceDaily", "CircuitId")};
let Before = ${BEFORE("NetResilienceDaily", "CircuitId")};
let P = NetResilienceDaily() | where Timestamp >= _prevStart and Timestamp < _end | extend Cur = Timestamp >= _start;
print ${snap("AtRisk", "count()", "Severity > 0")}, ${snap("Shared", "count()", 'Protected and SharedKind != "None"')}, ${snap("Unprotected", "count()", 'Criticality == "critical" and not(Protected)')}, ${snap("Exposed", "sum(MonthlyQar)", "Severity > 0")}, ${snap("Outage", "sum(OutageMinYear)")}, ${pair("Hit", "P", 'dcountif(CircuitId, Status != "up")')}`,
      tiles: [tile("AtRisk", "Circuits with a single point of failure", "int", { better: "down" }), tile("Shared", "Protected circuits sharing a cable, duct or building", "int", { better: "down" }), tile("Unprotected", "Critical circuits with no protection", "int", { better: "down" }), tile("Exposed", "Monthly revenue on those circuits", "qar", { better: "down" }), tile("Outage", "Expected outage, all circuits (minutes a year)", "int", { better: "down" }), tile("Hit", "Circuits a cut took down or rerouted", "int", { better: "down" })],
    },
    visuals: [
      V("shared", "What the main and protection paths share", "bar", `${LATEST("NetResilienceDaily", "CircuitId")}\n| where Severity > 0\n| summarize Circuits = count() by Shared = SharedKind\n| order by Circuits desc`, { x: "Shared", y: ["Circuits"], format: "int", horizontal: true }),
      V("exposed", "Monthly revenue exposed, by criticality", "donut", `${LATEST("NetResilienceDaily", "CircuitId")}\n| where Severity > 0\n| summarize Monthly = sum(MonthlyQar) by Criticality\n| order by Monthly desc`, { x: "Criticality", y: ["Monthly"], format: "qar" }),
      V("riskiest", "The riskiest circuits", "table", `${LATEST("NetResilienceDaily", "CircuitId")}\n| where Severity > 0\n| project Rank, Circuit = CircuitId, Client, Criticality, Shared = SharedKind, Element = SharedElement, Score, Monthly = MonthlyQar, Availability = AvailabilityPct, Outage = OutageMinYear\n| order by Rank asc\n| take 20`, { formats: { Rank: "int", Score: "int", Monthly: "qar", Availability: "pct2", Outage: "minutes" }, labels: { Element: "Shared element", Outage: "Expected outage a year" }, span: 2 }),
      V("clients", "Expected outage a year, by client", "bar", `${LATEST("NetResilienceDaily", "CircuitId")}\n| summarize Outage = round(sum(OutageMinYear), 0) by Client\n| top 12 by Outage`, { x: "Client", y: ["Outage"], format: "minutes", horizontal: true }),
      V("hit", "Cuts that took audited circuits down or onto their diverse route", "table", `NetResilienceDaily()\n| where Timestamp >= _start and Timestamp < _end and Status != "up"\n| project Day = bin(Timestamp + 3h, 1d), Circuit = CircuitId, Client, Criticality, Status, Shared = SharedKind\n| order by Day desc, Criticality asc`, { span: 2 }),
    ],
  },
  {
    id: "international",
    group: "planning",
    title: "International capacity (GBI)",
    audience: "Chief Technology Officer",
    summary: "Gulf Bridge International's segments day by day: design and lit capacity, what is provisioned on it (circuits, protection and the carriers' capacity), peak traffic and the spare, the international exits from Qatar, the North Express Route since its commissioning, and the revenue each segment carries.",
    icon: "globe",
    kpis: {
      kql: `let Today = ${LATEST("NetIntlDaily", "SegmentId")};
let Before = ${BEFORE("NetIntlDaily", "SegmentId")};
let Exits = ${EXITS};
print ${snap("Exit", "100.0 * sum(ProvisionedGbps) / (1000.0 * sum(LitTbps))", "SegmentId in (Exits)")}, ${snap("Peak", "100.0 * sum(PeakTrafficGbps) / (1000.0 * sum(LitTbps))", "SegmentId in (Exits)")}, ${snap("Spare", "sum(SpareGbps)", "SegmentId in (Exits)")}, ${snap("Hottest", "max(UtilisationPct)", 'Kind == "subsea"')}, ${snap("Lit", "sum(LitTbps)", 'System == "GBICS"')}, ${snap("Revenue", "sum(MonthlyQar)")}`,
      tiles: [tile("Exit", "Provisioned on the international exits (S1, S2, S3, T1)", "pct", { better: "neutral" }), tile("Peak", "Peak traffic on the exits", "pct", { better: "neutral" }), tile("Spare", "Spare on the exits (Gbps)", "int"), tile("Hottest", "Fullest subsea segment", "pct", { better: "down" }), tile("Lit", "Lit on the GBI Cable System (Tbps)", "num1"), tile("Revenue", "International revenue a month", "qar")],
    },
    visuals: [
      V("exits", "Provisioned on the international exits, by day", "line", `${DAILY("NetIntlDaily", "SegmentId")}\n| where SegmentId in (${EXITS})\n| project Day, Exit = SegmentId, Utilisation = UtilisationPct\n| order by Day asc`, { x: "Day", long: { series: "Exit", value: "Utilisation" }, format: "pct", map: { Exit: EXIT_NAMES }, span: 2 }),
      V("segments", "Provisioned and spare by segment (Tbps)", "stacked", `${LATEST("NetIntlDaily", "SegmentId")}\n| project Segment = strcat(SegmentId, " · ", FromNode, " → ", ToNode), Provisioned = round(ProvisionedGbps / 1000.0, 2), Spare = round(SpareGbps / 1000.0, 2)\n| order by Provisioned desc`, { x: "Segment", y: ["Provisioned", "Spare"], format: "num2", horizontal: true, labels: { Provisioned: "Provisioned (Tbps)", Spare: "Spare (Tbps)" } }),
      V("peak", "Lit, provisioned and peak traffic on the exits (Tbps)", "line", `${DAILY("NetIntlDaily", "SegmentId")}\n| where SegmentId in (${EXITS})\n| summarize Lit = round(sum(LitTbps), 1), Provisioned = round(sum(ProvisionedGbps) / 1000.0, 2), Peak = round(sum(PeakTrafficGbps) / 1000.0, 2) by Day\n| order by Day asc`, { x: "Day", y: ["Lit", "Provisioned", "Peak"], format: "num2", labels: { Lit: "Lit", Provisioned: "Provisioned", Peak: "Peak traffic" } }),
      V("systems", "International revenue by system", "donut", `${LATEST("NetIntlDaily", "SegmentId")}\n| summarize Monthly = sum(MonthlyQar) by System\n| order by Monthly desc`, { x: "System", y: ["Monthly"], format: "qar" }),
      V("table", "Every segment now", "table", `${LATEST("NetIntlDaily", "SegmentId")}\n| project Segment = SegmentId, Name = Segment, System, Lit = LitTbps, Design = DesignTbps, Utilisation = UtilisationPct, Peak = PeakUtilisationPct, Spare = SpareGbps, Circuits, Monthly = MonthlyQar, Status\n| order by Utilisation desc`, { formats: { Lit: "num1", Design: "num1", Utilisation: "pct", Peak: "pct", Spare: "int", Circuits: "int", Monthly: "qar" }, labels: { Lit: "Lit (Tbps)", Design: "Design (Tbps)", Peak: "Peak traffic", Spare: "Spare (Gbps)" }, span: 2 }),
    ],
  },
  {
    id: "orders",
    group: "delivery",
    title: "Orders and supply time",
    audience: "Service Delivery",
    summary: "Orders delivered against the 10-working-day supply time, how long they took, what is late and what is in the pipeline now.",
    icon: "workflow",
    kpis: {
      kql: `let O = ${O_DONE_PREV};
print ${pair("Delivered", "O", "count()")}, ${pair("OnTime", "O", "100.0 * countif(OnTime) / count()")}, ${pair("Median", "O", "percentile(SupplyDays, 50)")}, ${pair("Comp", "O", "sum(CompensationDays)")},
  Open = toscalar(${ORDERS} | where Status == "open" | count), Pipeline = toscalar(${ORDERS} | where Status == "open" | summarize sum(QuoteQar))`,
      tiles: [tile("Delivered", "Orders delivered", "int"), tile("OnTime", "Delivered on time", "pct"), tile("Median", "Median supply time (working days)", "num1", { better: "down" }), tile("Comp", "Free days owed for late supply", "int", { better: "down" }), tile("Open", "Orders in flight", "int"), tile("Pipeline", "First-year value in flight", "qar")],
    },
    visuals: [
      V("by-week", "Orders delivered by week and product", "stacked", `${O_DONE}\n| summarize Orders = count() by Week = startofweek(RfsAt + 3h), Product\n| order by Week asc`, { x: "Week", long: { series: "Product", value: "Orders" }, format: "int", span: 2 }),
      V("stages", "Orders in flight by stage", "bar", `${ORDERS}\n| where Status == "open"\n| summarize Orders = count() by Stage\n| order by Orders desc`, { x: "Stage", y: ["Orders"], format: "int", horizontal: true }),
      V("supply", "Supply time (working days)", "column", `${O_DONE}\n| summarize Orders = count() by Days = tostring(iff(SupplyDays > 15, 16, SupplyDays))\n| extend Days = iff(Days == "16", "over 15", Days)\n| order by toint(Days) asc`, { x: "Days", y: ["Orders"], format: "int" }),
    ],
  },
  {
    id: "revenue",
    group: "commercial",
    title: "Revenue by client, sector and product",
    audience: "Commercial Director",
    summary: "Monthly recurring charges over 24 months by sector, the largest clients and the product mix, with set-up charges and credits.",
    icon: "trending-up",
    kpis: {
      kql: `let M = NetRevenue() | summarize Mrc = sum(MrcQar), Nrc = sum(NrcQar), Credits = sum(CreditsQar), Services = sum(Services), Clients = dcount(ClientId) by Month;
let lastMonth = toscalar(M | summarize max(Month));
print Mrc = toscalar(M | where Month == lastMonth | project Mrc), Mrc_prev = toscalar(M | where Month == datetime_add("month", -12, lastMonth) | project Mrc),
  Services = toscalar(M | where Month == lastMonth | project Services), Services_prev = toscalar(M | where Month == datetime_add("month", -12, lastMonth) | project Services),
  Nrc = toscalar(M | where Month > datetime_add("month", -3, lastMonth) | summarize sum(Nrc)), Credits = toscalar(M | where Month > datetime_add("month", -3, lastMonth) | summarize sum(Credits)),
  Clients = toscalar(M | where Month == lastMonth | project Clients)`,
      tiles: [tile("Mrc", "Monthly recurring charges (vs a year ago)", "qar"), tile("Services", "Services billed (vs a year ago)", "int"), tile("Nrc", "Set-up charges · 3 months", "qar"), tile("Credits", "Credits · 3 months", "qar", { better: "down" }), tile("Clients", "Clients billed", "int")],
    },
    visuals: [
      V("by-sector", "Monthly recurring charges by sector", "stacked", `NetRevenue()\n| summarize Mrc = sum(MrcQar) by Month, Sector\n| order by Month asc`, { x: "Month", long: { series: "Sector", value: "Mrc" }, format: "qar", span: 2 }),
      V("clients", "Largest clients this month", "bar", `let lastMonth = toscalar(NetRevenue() | summarize max(Month));\nNetRevenue()\n| where Month == lastMonth\n| summarize Mrc = sum(MrcQar) by Client\n| top 12 by Mrc`, { x: "Client", y: ["Mrc"], format: "qar", horizontal: true }),
      V("products", "Product mix this month", "donut", `let lastMonth = toscalar(NetRevenue() | summarize max(Month));\nNetRevenue()\n| where Month == lastMonth\n| summarize Mrc = sum(MrcQar) by Product\n| order by Mrc desc`, { x: "Product", y: ["Mrc"], format: "qar" }),
    ],
  },
  {
    id: "client-health",
    group: "commercial",
    title: "Client health and revenue at risk",
    audience: "Chief Executive Officer",
    summary: "Every client's health score day by day (availability, outages and breaches, credits, complaints, disputes, overdue invoices, service reviews, the renewal and growth), its tier, and the annual revenue at risk; what pulls the scores down and the clients to call first.",
    icon: "heart-pulse",
    kpis: {
      kql: `let Today = ${LATEST("NetClientHealthDaily", "ClientId")};
let Before = ${BEFORE("NetClientHealthDaily", "ClientId")};
print ${snap("AtRisk", "sum(RevenueAtRiskQar)")}, ${snap("Score", "sum(Score * ArrQar) / sum(ArrQar)")}, ${snap("Red", "count()", 'Tier == "at_risk"')}, ${snap("Watch", "count()", 'Tier == "watch"')}, ${snap("Renewals", "count()", "isnotnull(RenewalDays) and RenewalDays between (0 .. 183)")}, ${snap("Arr", "sum(ArrQar)")}`,
      tiles: [tile("AtRisk", "Revenue at risk (a year)", "qar", { better: "down" }), tile("Score", "Health score, weighted by revenue", "num1"), tile("Red", "Clients at risk", "int", { better: "down" }), tile("Watch", "Clients on watch", "int", { better: "down" }), tile("Renewals", "Renewal decisions within 6 months", "int", { better: "neutral" }), tile("Arr", "Annual revenue of QNBN's clients", "qar")],
    },
    visuals: [
      V("at-risk", "Revenue at risk by tier", "stacked", `${DAILY("NetClientHealthDaily", "ClientId")}\n| where RevenueAtRiskQar > 0\n| summarize AtRisk = round(sum(RevenueAtRiskQar), 0) by Day, Tier = TierLabel\n| order by Day asc`, { x: "Day", long: { series: "Tier", value: "AtRisk" }, format: "qar", order: ["At risk", "Watch"], span: 2 }),
      V("tiers", "Clients by tier", "donut", `${LATEST("NetClientHealthDaily", "ClientId")}\n| summarize Clients = count() by Tier = TierLabel\n| order by Clients desc`, { x: "Tier", y: ["Clients"], format: "int" }),
      V("drivers", "What pulls the scores down (points lost, all clients)", "bar", `${LATEST("NetClientHealthDaily", "ClientId")}\n| mv-expand D = Drivers\n| summarize Points = round(sum(todouble(D.points)), 1) by Driver = tostring(D.label)\n| where Points > 0\n| order by Points desc`, { x: "Driver", y: ["Points"], format: "num1", horizontal: true }),
      V("segments", "Health score by revenue segment, weighted by revenue", "line", `${DAILY("NetClientHealthDaily", "ClientId")}\n| summarize Score = round(sum(Score * ArrQar) / sum(ArrQar), 1) by Day, Segment\n| order by Day asc`, { x: "Day", long: { series: "Segment", value: "Score" }, format: "num1" }),
      V("call", "The clients to call first", "table", `${LATEST("NetClientHealthDaily", "ClientId")}\n| where Tier != "healthy"\n| project Client, Sector, Score, Tier = TierLabel, Driver = TopDriver, Revenue = ArrQar, AtRisk = RevenueAtRiskQar, Renewal = RenewalDays, Manager = AccountManager\n| order by AtRisk desc, Score asc\n| take 20`, { formats: { Score: "int", Revenue: "qar", AtRisk: "qar", Renewal: "int" }, labels: { Driver: "Biggest driver", Revenue: "Annual revenue", AtRisk: "Revenue at risk", Renewal: "Days to the renewal notice", Manager: "Account manager" }, span: 2 }),
    ],
  },
  {
    id: "revenue-assurance",
    group: "commercial",
    title: "Revenue assurance",
    audience: "Chief Financial Officer",
    summary: "What the network and the contracts say QNBN should earn against what it billed, credited and claimed: findings by check (live but not billed, billed after ceasing, off-tariff prices, avoidable credits, damage claims not raised, renewals on legacy prices, late-payment charges), the QAR at stake and who owns it, what is open now and what was closed.",
    icon: "receipt",
    kpis: {
      kql: `let F = NetAssuranceFindings() | where Event == "found" and Timestamp >= _prevStart and Timestamp < _end | extend Cur = Timestamp >= _start;
let C = NetAssuranceFindings() | where ${CLOSED} and Timestamp >= _prevStart and Timestamp < _end | extend Cur = Timestamp >= _start;
let Open = ${OPEN_FINDINGS};
print ${pair("Found", "F", "sum(AmountQar)")}, ${pair("Findings", "F", "count()")}, ${pair("Cleared", "C", "count()")},
  OpenQar = toscalar(Open | summarize V = sum(AmountQar)), Leakage = toscalar(Open | where Direction == "leakage" | summarize V = sum(AmountQar)), Recurring = toscalar(Open | where Recurring | summarize V = sum(MonthlyQar)), Recovery = toscalar(Open | where Status == "in_recovery" | summarize V = sum(AmountQar))`,
      tiles: [tile("Found", "Found in the period", "qar", { better: "neutral" }), tile("Findings", "Findings raised", "int", { better: "neutral" }), tile("OpenQar", "Open now", "qar", { better: "down" }), tile("Leakage", "Leakage open now", "qar", { better: "down" }), tile("Recurring", "Recurring leakage a month (open)", "qar", { better: "down" }), tile("Recovery", "In recovery now", "qar"), tile("Cleared", "Closed in the period", "int")],
    },
    visuals: [
      V("found", "Found by day and check", "stacked", `NetAssuranceFindings()\n| where Event == "found" and Timestamp >= _start and Timestamp < _end\n| summarize Qar = round(sum(AmountQar), 0) by Day = ${DAY()}, Finding = TypeLabel\n| order by Day asc`, { x: "Day", long: { series: "Finding", value: "Qar" }, format: "qar", span: 2 }),
      V("checks", "Open now, by check", "bar", `${OPEN_FINDINGS}\n| summarize Qar = round(sum(AmountQar), 0) by Finding = TypeLabel\n| order by Qar desc`, { x: "Finding", y: ["Qar"], format: "qar", horizontal: true }),
      V("clients", "Open now, by client", "bar", `${OPEN_FINDINGS}\n| where isnotempty(Client)\n| summarize Qar = round(sum(AmountQar), 0) by Client\n| top 12 by Qar`, { x: "Client", y: ["Qar"], format: "qar", horizontal: true }),
      V("direction", "Leakage, over-billing and avoidable cost (open)", "donut", `${OPEN_FINDINGS}\n| summarize Qar = round(sum(AmountQar), 0) by Direction\n| order by Qar desc`, { x: "Direction", y: ["Qar"], format: "qar", map: { Direction: { leakage: "Leakage", overbilling: "Over-billing (refund risk)", cost: "Avoidable cost" } } }),
      V("closed", "Closed in the period, and why", "bar", `NetAssuranceFindings()\n| where ${CLOSED} and Timestamp >= _start and Timestamp < _end\n| summarize Qar = round(sum(AmountQar), 0) by Outcome = coalesce(Outcome, Event)\n| order by Qar desc`, { x: "Outcome", y: ["Qar"], format: "qar", horizontal: true }),
      V("open", "The open findings", "table", `${OPEN_FINDINGS}\n| project Finding = FindingId, Client, Kind = TypeLabel, Title, Qar = AmountQar, Owner = strcat(OwnerTeam, " · ", Owner), Since, Status\n| order by Qar desc\n| take 25`, { formats: { Qar: "qar" }, labels: { Kind: "Check", Qar: "QAR at stake" }, span: 2 }),
    ],
  },
  {
    id: "field",
    group: "network",
    title: "Field crews and contractors",
    audience: "Field Operations",
    summary: "Who went out, how long the drive and the work took by region, and how much went to the maintenance contractors.",
    icon: "hard-hat",
    kpis: {
      kql: `let J = NetJobs() | where Timestamp >= _prevStart and Timestamp < _end | extend Cur = Timestamp >= _start;
print ${pair("Jobs", "J", "count()")}, ${pair("Travel", "J", "avg(TravelMin)")}, ${pair("Work", "J", "avg(WorkMin)")}, ${pair("Contractors", "J", "100.0 * countif(Crew !contains 'field team') / count()")}`,
      tiles: [tile("Jobs", "Field jobs", "int"), tile("Travel", "Average drive", "minutes", { better: "down" }), tile("Work", "Average time on site", "minutes", { better: "down" }), tile("Contractors", "Jobs by contractors", "pct")],
    },
    visuals: [
      V("crews", "Jobs by crew", "bar", `NetJobs()\n| where Timestamp >= _start and Timestamp < _end\n| summarize Jobs = count() by Crew\n| order by Jobs desc`, { x: "Crew", y: ["Jobs"], format: "int", horizontal: true }),
      V("travel", "Average drive by region", "bar", `NetJobs()\n| where Timestamp >= _start and Timestamp < _end and isnotnull(TravelMin)\n| summarize Minutes = round(avg(TravelMin), 0) by Region\n| order by Minutes desc`, { x: "Region", y: ["Minutes"], format: "minutes", horizontal: true }),
      V("kinds", "Jobs by day: repairs and orders", "stacked", `NetJobs()\n| where Timestamp >= _start and Timestamp < _end\n| summarize Jobs = count() by Day = ${DAY()}, Kind\n| order by Day asc`, { x: "Day", long: { series: "Kind", value: "Jobs" }, format: "int", span: 2 }),
    ],
  },
  {
    id: "handovers",
    group: "network",
    title: "Shift handovers",
    audience: "Duty NOC Manager",
    summary: "Every 07:00 and 19:00 handover between the duty NOC managers: what was handed over (open incidents, repair deadlines in the shift and those already late, risks, works and conflicts), whether the AI wrote it, and how soon the incoming manager acknowledged it.",
    icon: "clipboard-check",
    kpis: {
      kql: `let Hd = ${HANDOVERS} | where SlotAt >= _prevStart and SlotAt < _end | extend Cur = SlotAt >= _start;
print ${pair("Handovers", "Hd", "count()")}, ${pair("Ack15", "Hd", "100.0 * countif(AckMinutes <= 15) / count()")}, ${pair("AckMin", "Hd", "avg(AckMinutes)")}, ${pair("Ai", "Hd", '100.0 * countif(Narrative == "ai") / count()')}, ${pair("Incidents", "Hd", "avg(Incidents)")}, ${pair("Late", "Hd", "sum(LateDeadlines)")}`,
      tiles: [tile("Handovers", "Shift handovers", "int", { better: "neutral" }), tile("Ack15", "Acknowledged within 15 minutes", "pct"), tile("AckMin", "Minutes to acknowledge (average)", "minutes", { better: "down" }), tile("Ai", "Written by the AI", "pct"), tile("Incidents", "Open incidents handed over (average)", "num1", { better: "down" }), tile("Late", "Repair deadlines already late at handover", "int", { better: "down" })],
    },
    visuals: [
      V("ack", "Minutes to acknowledge, day and night shifts", "line", `${HANDOVERS}\n| where SlotAt >= _start and SlotAt < _end\n| summarize Minutes = round(avg(AckMinutes), 1) by Day = ${DAY("SlotAt")}, Shift = IncomingShift\n| order by Day asc`, { x: "Day", long: { series: "Shift", value: "Minutes" }, format: "minutes" }),
      V("handed", "What was handed over", "stacked", `${HANDOVERS}\n| where SlotAt >= _start and SlotAt < _end\n| summarize Incidents = sum(Incidents), Deadlines = sum(Deadlines), Risks = sum(Risks), Works = sum(Works) by Day = ${DAY("SlotAt")}\n| order by Day asc`, { x: "Day", y: ["Incidents", "Deadlines", "Risks", "Works"], format: "int", labels: { Incidents: "Open incidents", Deadlines: "Repair deadlines in the shift", Works: "Works and changes" } }),
      V("managers", "Handovers taken by each duty NOC manager", "bar", `${HANDOVERS}\n| where SlotAt >= _start and SlotAt < _end\n| summarize Handovers = count() by Manager = IncomingManager\n| order by Handovers desc`, { x: "Manager", y: ["Handovers"], format: "int", horizontal: true }),
      V("latest", "The latest handovers", "table", `${HANDOVERS}\n| where SlotAt < _end + 1d\n| project Handover = SlotAt, Shift = IncomingShift, From = OutgoingManager, To = IncomingManager, Headline, Incidents, Deadlines, Works, Acknowledged = AcknowledgedAt, Minutes = AckMinutes\n| order by Handover desc\n| take 20`, { formats: { Incidents: "int", Deadlines: "int", Works: "int", Minutes: "minutes" }, labels: { Minutes: "Minutes to acknowledge" }, span: 2 }),
    ],
  },
  {
    id: "ai-noc",
    group: "ai",
    title: "The AI workforce in the NOC",
    audience: "Chief Operating Officer",
    summary: "Missions the agents ran (major incidents, fault restorations, service deliveries), the people's time they returned and the value recorded.",
    icon: "sparkles",
    kpis: {
      kql: `let M = NetMissions() | where Timestamp >= _prevStart and Timestamp < _end | extend Cur = Timestamp >= _start;
let V = NetValue() | where Timestamp >= _prevStart and Timestamp < _end | extend Cur = Timestamp >= _start;
print ${pair("Missions", "M", "count()")}, ${pair("Hours", "M", "sum(StaffMinutes) / 60.0")}, ${pair("Calls", "M", "sum(Calls)")}, ${pair("Emails", "M", "sum(Emails)")}, ${pair("Value", "V", "sum(AmountQar)")}`,
      tiles: [tile("Missions", "Missions completed", "int"), tile("Hours", "People's hours returned", "num1"), tile("Calls", "Calls made by agents", "int"), tile("Emails", "Client updates sent", "int"), tile("Value", "Value recorded", "qar")],
    },
    visuals: [
      V("by-week", "Missions by week", "stacked", `NetMissions()\n| where Timestamp >= _start and Timestamp < _end\n| summarize Missions = count() by Week = startofweek(Timestamp + 3h), Label\n| order by Week asc`, { x: "Week", long: { series: "Label", value: "Missions" }, format: "int", span: 2 }),
      V("value", "Value by category", "donut", `NetValue()\n| where Timestamp >= _start and Timestamp < _end\n| summarize Value = sum(AmountQar) by Category\n| order by Value desc`, { x: "Category", y: ["Value"], format: "qar" }),
      V("leads", "Missions led by each agent", "bar", `NetMissions()\n| where Timestamp >= _start and Timestamp < _end\n| summarize Missions = count() by Lead\n| order by Missions desc`, { x: "Lead", y: ["Missions"], format: "int", horizontal: true, map: { Lead: { operations: "Yousef · NOC", frontoffice: "Reem · Service delivery", concierge: "Layla · Service desk", transport: "Karim · Field dispatch", finance: "Amira · SLA" } } }),
    ],
  },
];
