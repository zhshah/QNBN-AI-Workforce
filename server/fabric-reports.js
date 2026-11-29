import { auditLog } from "./audit-log.js";
import { config } from "./config.js";
import { hotelToday } from "./crm.js";
import { fabric, kqlErrorText } from "./fabric.js";
import { HOTEL_UTC_OFFSET_H } from "./fabric-schema.js";
import { limits } from "./kql-guard.js";
import { AGENTS } from "./personas.js";
import { valueLedger } from "./value.js";
import { TELECOM_GROUPS, TELECOM_REPORTS } from "./fabric-reports-telecom.js";

/**
 * The Fabric tab's reports: a catalogue by audience, each a few KPI tiles and visuals from fixed KQL over the timeline
 * functions (the history shifted to end yesterday, plus today's live rows). A period is the last 7, 30 or 90 complete
 * hotel days; tiles compare with the period before. Value figures come from the value ledger (server/value.js), so they
 * are the same numbers, by the same rules, as every other screen. Results are cached for five minutes; a visual that
 * fails shows its error without breaking the report.
 */

export const PERIODS = [7, 30, 90];
const CACHE_MS = 5 * 60_000;
const MAX_PARALLEL = 6;
const MAX_ROWS = 1_000;
const OFF = HOTEL_UTC_OFFSET_H;

export const GROUPS = [
  { id: "executive", label: "Executive", text: "The hotel on one page: revenue, value and the scorecard." },
  { id: "finance", label: "Revenue & finance", text: "Rooms, channels, extras, recovery, AI cost and purchasing." },
  { id: "guests", label: "Front office & guests", text: "Arrivals, satisfaction and every conversation." },
  { id: "operations", label: "Operations", text: "Missions, housekeeping, maintenance and energy." },
  { id: "ai", label: "AI workforce & automation", text: "What each agent did and how much runs by itself." },
  { id: "technology", label: "Technology", text: "Integrations, AI models and the IoT estate." },
  { id: "people", label: "People", text: "Shifts, cover, overtime and the hours AI returned." },
];

// ---- labels the rows carry as codes ----
export const COUNTRY = { QAT: "Qatar", SAU: "Saudi Arabia", ARE: "UAE", KWT: "Kuwait", OMN: "Oman", BHR: "Bahrain", GBR: "United Kingdom", USA: "United States", IND: "India", PAK: "Pakistan", DEU: "Germany", FRA: "France", ITA: "Italy", ESP: "Spain", CHN: "China", JPN: "Japan", KOR: "South Korea", AUS: "Australia", EGY: "Egypt", JOR: "Jordan", LBN: "Lebanon", TUR: "Türkiye", PHL: "Philippines", CAN: "Canada", NLD: "Netherlands", BRA: "Brazil", ZAF: "South Africa" };
const TALK_CHANNEL = { phone: "Outbound calls", inbound: "Incoming calls", concierge: "Lobby avatar", agent: "Agent calls (staff & partners)", whatsapp: "WhatsApp", sms: "SMS", email: "Email" };
const SERVICE = { "d365-service": "Dynamics 365 Customer Service", "d365-sales": "Dynamics 365 Sales", "d365-cc": "Dynamics 365 Contact Center", d365: "Dynamics 365", m365: "Microsoft 365 (Graph)", "acs-email": "ACS Email", "acs-sms": "ACS SMS", "acs-whatsapp": "ACS WhatsApp", "acs-calls": "ACS Call Automation", sql: "Azure SQL", "fabric-query": "Fabric KQL queries" };
const TRIGGER = { conversation: "A guest conversation", watch: "The AI watch (hotel clock)", iot: "A sensor warning (IoT)", operator: "A person in the console", signal: "An autopilot signal", autonomy: "Autonomous operations", email: "An email" };
const MODE = { auto: "Acted on its own", approval: "After a manager's approval", notify: "Noted for the team", deferred: "Deferred (workload cap)", shadow: "Logged (autonomy off)", manual: "A person said act now" };
const OUTCOME = { completed: "Completed", changes_requested: "Changes requested", callback_requested: "Call-back requested", voicemail: "Voicemail", declined: "Declined", ended_by_guest: "Ended by the guest" };
const LANGUAGE = { "English, Arabic": "English and Arabic" };

// Target time per mission type, minutes from start to resolved (the hotel's operating targets).
const SLA = { guest_request: 25, maintenance: 60, airport_transfer: 20, late_checkout: 30, late_arrival: 45, it_incident: 60, waitlist_offer: 60, staff_cover: 90, facility_maintenance: 1440, custom: 30 };
const slaCase = `case(${Object.entries(SLA).map(([t, m]) => `Type == "${t}", ${m}.0`).join(", ")}, 60.0)`;
const quote = (s) => `"${String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
const agentFn = () => `let _agent = (k: string) { case(${Object.values(AGENTS).map((a) => `k == ${quote(a.key)}, ${quote(a.name)}`).join(", ")}, k) };`;
const agentKeys = () => Object.keys(AGENTS).map(quote).join(", ");

/** The period lets every report query starts with (hotel days, in UTC; HotelKpis() is dated by the hotel date). */
export function periodHeader(days) {
  return [
    "let _end = HotelDayStart();",
    `let _start = _end - ${days}d;`,
    `let _prevStart = _start - ${days}d;`,
    `let _dEnd = startofday(now() + ${OFF}h);`,
    `let _dStart = _dEnd - ${days}d;`,
    `let _dPrev = _dStart - ${days}d;`,
    `let _grain = ${days > 31 ? "7d" : "1d"};`,
  ].join("\n");
}

// Query fragments: a function over the period (or over this and the previous period, with Cur = this period).
const inPeriod = (fn, extra = "") => `${fn}()\n| where Timestamp >= _start and Timestamp < _end${extra ? ` and ${extra}` : ""}`;
const withPrev = (fn, extra = "") => `${fn}()\n| where Timestamp >= _prevStart and Timestamp < _end${extra ? ` and ${extra}` : ""}\n| extend Cur = Timestamp >= _start`;
const KPIS = "HotelKpis()\n| where Date >= _dStart and Date < _dEnd";
const KPIS_PREV = "HotelKpis()\n| where Date >= _dPrev and Date < _dEnd\n| extend Cur = Date >= _dStart";
// Bookings by arrival date (CheckIn is the hotel date at 00:00 UTC): the history holds no future stays, so counting
// by booking date would fade towards the end of every period.
const ARRIVALS = (extra = "") => `HotelBookings()\n| where CheckIn >= _dStart and CheckIn < _dEnd${extra ? ` and ${extra}` : ""}`;
const ARRIVALS_PREV = "HotelBookings()\n| where CheckIn >= _dPrev and CheckIn < _dEnd\n| extend Cur = CheckIn >= _dStart";
const DIRECT = '"Hotel website", "Al Thuraya app", "Phone reservations", "AI concierge", "Walk-in"';
const DAY = `bin(Timestamp + ${OFF}h, _grain)`;
const HOUR = `hourofday(Timestamp + ${OFF}h)`;
const WEEKDAY = `toint(dayofweek(Timestamp + ${OFF}h) / 1d)`;
const CHAT = '("whatsapp", "sms")';
/** A tile pair: this period's value and the previous period's, from a let-bound table `t` filtered by `where`. */
const pair = (name, t, agg, where = "") => `${name} = toscalar(${t} | where Cur${where ? ` and ${where}` : ""} | summarize V = ${agg}), ${name}_prev = toscalar(${t} | where not(Cur)${where ? ` and ${where}` : ""} | summarize V = ${agg})`;
const share = (cond) => `100.0 * countif(${cond}) / count()`;

const tile = (key, label, format, more = {}) => ({ key, label, format, prev: `${key}_prev`, better: "up", ...more });
const valueTile = (key, label, pick, more = {}) => ({ key, label, format: "qar", from: "value", pick, better: "up", ...more });
const V = (id, title, type, kql, more = {}) => ({ id, title, type, kql, ...more });
const valueVisual = (id, title, type, build, more = {}) => ({ id, title, type, from: "value", build, ...more });

// Value-ledger visuals (the rules in server/mission-value.js), shared by several reports.
const VALUE_BY_CATEGORY = valueVisual("value-categories", "AI value by category (value rules)", "bar", (v) => ({ columns: [{ name: "Category", type: "string" }, { name: "Value", type: "real" }], rows: v.categories.filter((c) => c.subtotal).map((c) => ({ Category: c.label, Value: c.subtotal })) }), { x: "Category", y: ["Value"], format: "qar" });
const VALUE_DAILY = valueVisual("value-daily", "Value created and AI cost per day (value rules)", "combo", (v) => ({ columns: [{ name: "Day", type: "datetime" }, { name: "Created", type: "real" }, { name: "Cost", type: "real" }], rows: v.daily.map((d) => ({ Day: `${d.date}T00:00:00Z`, Created: d.created, Cost: d.cost })) }), { x: "Day", bars: ["Created"], lines: ["Cost"], format: "qar", labels: { Created: "Value created", Cost: "AI running cost" } });
const valueLines = (keys, title = "How the value adds up (value rules)") =>
  valueVisual(
    `value-lines${keys ? `-${keys.join("-")}` : ""}`,
    title,
    "table",
    (v) => ({
      columns: [{ name: "Category", type: "string" }, { name: "What", type: "string" }, { name: "Count", type: "real" }, { name: "Each", type: "real" }, { name: "Total", type: "real" }, { name: "Why", type: "string" }],
      rows: v.categories.filter((c) => !keys || keys.includes(c.key)).flatMap((c) => c.lines.map((l) => ({ Category: c.label, What: l.what, Count: l.count, Each: Math.round(l.unit * 100) / 100, Total: l.total, Why: l.formula }))),
    }),
    { formats: { Count: "int", Each: "qar2", Total: "qar" }, span: 2 },
  );

/** The catalogue. Each report: tiles (one KQL row, or the value ledger) and visuals (KQL rows, or the value ledger). */
export const REPORTS = [
  // ---------------- Executive ----------------
  {
    id: "gm-brief",
    group: "executive",
    title: "General Manager's daily brief",
    audience: "General Manager",
    summary: "Yesterday against the period's average: occupancy, rate, revenue and guests, what the AI workforce did and what needs attention today.",
    icon: "sunrise",
    agents: true,
    compare: "average",
    kpis: {
      kql: `let k = ${KPIS};
let y = HotelKpis() | where Date == _dEnd - 1d;
let rev = ${inPeriod("HotelPostings", 'Kind == "charge"')} | summarize Revenue = sum(AmountQar) by Day = bin(Timestamp + ${OFF}h, 1d);
let fb = ${inPeriod("HotelFeedback")};
print
  Occupancy = toscalar(y | summarize max(OccupancyPct)), Occupancy_prev = toscalar(k | summarize avg(OccupancyPct)),
  Adr = toscalar(y | summarize max(AdrQar)), Adr_prev = toscalar(k | summarize avg(AdrQar)),
  RevPar = toscalar(y | summarize max(RevParQar)), RevPar_prev = toscalar(k | summarize avg(RevParQar)),
  Revenue = toscalar(rev | where Day == _dEnd - 1d | summarize sum(Revenue)), Revenue_prev = toscalar(rev | summarize avg(Revenue)),
  Csat = toscalar(fb | where Timestamp >= _end - 1d | summarize avg(Csat)), Csat_prev = toscalar(fb | summarize avg(Csat)),
  Arrivals = toscalar(y | summarize max(Arrivals)), Arrivals_prev = toscalar(k | summarize avg(Arrivals)),
  Missions = toscalar(y | summarize max(AiMissions)), Missions_prev = toscalar(k | summarize avg(AiMissions)),
  Conversations = toscalar(y | summarize max(AiConversations)), Conversations_prev = toscalar(k | summarize avg(AiConversations))`,
      tiles: [tile("Occupancy", "Occupancy yesterday", "pct"), tile("Adr", "Average rate yesterday", "qar"), tile("RevPar", "RevPAR yesterday", "qar"), tile("Revenue", "Total revenue yesterday", "qar"), tile("Csat", "Guest satisfaction yesterday", "csat"), tile("Arrivals", "Arrivals yesterday", "int"), tile("Missions", "AI missions completed", "int"), tile("Conversations", "AI conversations", "int")],
    },
    visuals: [
      V("revenue", "Revenue by day", "stacked", `${inPeriod("HotelPostings", 'Kind == "charge"')}
| extend Stream = case(Category in ("Room", "Upgrade"), "Rooms", Category == "Food & beverage", "Food & beverage", Category == "Events", "Events", Category == "Spa", "Spa", "Other")
| summarize Revenue = sum(AmountQar) by Day = ${DAY}, Stream
| order by Day asc`, { x: "Day", long: { series: "Stream", value: "Revenue" }, format: "qar", order: ["Rooms", "Food & beverage", "Events", "Spa", "Other"], span: 2 }),
      V("occupancy", "Occupancy and average rate", "combo", `${KPIS}
| summarize Occupancy = round(avg(OccupancyPct), 1), ADR = round(sum(RoomRevenueQar) / sum(RoomsSold), 0) by Day = bin(Date, _grain)
| order by Day asc`, { x: "Day", bars: ["Occupancy"], lines: ["ADR"], formats: { Occupancy: "pct", ADR: "qar" }, labels: { ADR: "Average rate" } }),
      V("attention", "What needs attention today", "table", `union
  (HotelDetections() | summarize arg_max(Timestamp, *) by DetectionId | where State in ("open", "in_progress") | project Area = "Building", Item = Title, Since = Timestamp, Owner = _agent(Agent), Detail = strcat(Severity, " · ", round(Confidence * 100), "% confidence")),
  (HotelProcurement() | where Kind == "invoice" and Status == "on_hold" and Timestamp >= _end - 7d | project Area = "Finance", Item = strcat("Invoice on hold · ", Supplier), Since = Timestamp, Owner = _agent("finance"), Detail = MatchResult),
  (HotelFeedback() | where Timestamp >= _end - 3d and NpsGroup == "Detractor" and not(Recovered) | project Area = "Guests", Item = strcat("Unhappy guest · ", RoomType), Since = Timestamp, Owner = _agent("concierge"), Detail = strcat_array(Themes, ", "))
| top 12 by Since desc`, { span: 2 }),
      V("satisfaction", "Guest satisfaction", "combo", `${inPeriod("HotelFeedback")}
| summarize NPS = round(100.0 * (countif(Nps >= 9) - countif(Nps <= 6)) / count(), 0), CSAT = round(avg(Csat), 2) by Day = ${DAY}
| order by Day asc`, { x: "Day", bars: ["NPS"], lines: ["CSAT"], formats: { NPS: "int", CSAT: "csat" }, labels: { NPS: "Net promoter score", CSAT: "CSAT (1-5)" } }),
      V("agents", "Missions completed by each agent", "bar", `${inPeriod("HotelMissions", 'Status == "completed"')}
| summarize Missions = count() by Agent = _agent(Lead)
| order by Missions desc`, { x: "Agent", y: ["Missions"], format: "int" }),
    ],
  },
  {
    id: "revenue-value",
    group: "executive",
    title: "Revenue and the value AI created",
    audience: "Owner, General Manager, Finance",
    summary: "Every riyal the hotel earned in the period by stream, and the value the AI agents created by the value rules (on the expected basis), net of their own AI and Azure cost.",
    icon: "landmark",
    kpis: {
      kql: `let p = ${withPrev("HotelPostings", 'Kind == "charge"')};
let k = ${KPIS_PREV};
print
  ${pair("Revenue", "p", "sum(AmountQar)")},
  ${pair("Rooms", "p", "sum(AmountQar)", 'Category in ("Room", "Upgrade")')},
  ${pair("Ancillary", "p", "sum(AmountQar)", 'not(Category in ("Room", "Upgrade"))')},
  PerRoom = toscalar(p | where Cur | summarize sum(AmountQar)) / toscalar(k | where Cur | summarize sum(RoomsSold)), PerRoom_prev = toscalar(p | where not(Cur) | summarize sum(AmountQar)) / toscalar(k | where not(Cur) | summarize sum(RoomsSold))`,
      tiles: [tile("Revenue", "Total revenue", "qar"), tile("Rooms", "Room revenue", "qar"), tile("Ancillary", "Food, spa, events & other", "qar"), tile("PerRoom", "Revenue per occupied room", "qar"), valueTile("created", "Value AI created", (v) => v.created, { hint: "By the value rules: expected basis" }), valueTile("cost", "AI and Azure running cost", (v) => v.cost, { better: "down" }), valueTile("net", "Net value after AI and Azure cost", (v) => v.total, { gold: true }), valueTile("roi", "Value per QAR of AI and Azure cost", (v) => v.sanity?.valuePerQarOfCost, { format: "x" })],
    },
    visuals: [
      V("mix", "Revenue mix", "donut", `${inPeriod("HotelPostings", 'Kind == "charge"')}
| summarize Revenue = sum(AmountQar) by Category
| order by Revenue desc`, { x: "Category", y: ["Revenue"], format: "qar" }),
      V("per-room", "Revenue per occupied room", "stacked", `let k = ${KPIS} | summarize Sold = sum(RoomsSold) by Day = bin(Date, _grain);
${inPeriod("HotelPostings", 'Kind == "charge"')}
| summarize RoomRev = sumif(AmountQar, Category in ("Room", "Upgrade")), OtherRev = sumif(AmountQar, not(Category in ("Room", "Upgrade"))) by Day = ${DAY}
| join kind=inner k on Day
| project Day, Rooms = round(RoomRev / Sold, 0), Other = round(OtherRev / Sold, 0)
| order by Day asc`, { x: "Day", y: ["Rooms", "Other"], format: "qar", labels: { Rooms: "Room revenue", Other: "Food, spa, events & other" } }),
      VALUE_BY_CATEGORY,
      VALUE_DAILY,
      valueLines(null),
    ],
  },
  {
    id: "kpi-scorecard",
    group: "executive",
    title: "KPI scorecard against targets",
    audience: "Management meeting",
    summary: "The hotel's headline indicators against their targets and the previous period: rooms, guests, the AI's work, operations and technology.",
    icon: "target",
    derive: "scorecard",
    kpis: { tiles: [{ key: "onTarget", label: "On target", format: "int" }, { key: "improving", label: "Better than last period", format: "int" }, { key: "watch", label: "Below target", format: "int", better: "down" }, { key: "measured", label: "Indicators measured", format: "int" }] },
    visuals: [
      V("scorecard", "Scorecard", "scorecard", `let k = ${KPIS_PREV};
let m = ${withPrev("HotelMissions")} | extend Sla = ${slaCase};
let c = ${withPrev("HotelConversations", 'Channel != "agent"')};
let f = ${withPrev("HotelFeedback")};
let h = ${withPrev("HotelHousekeeping", 'TaskType == "Departure clean"')};
let w = ${withPrev("HotelWorkforce")};
let i = ${withPrev("HotelIntegration")};
let pr = ${withPrev("HotelProcurement", 'Kind == "invoice"')};
let days = toreal(datetime_diff("day", _end, _start));
union
  (k | summarize Actual = avgif(OccupancyPct, Cur), Previous = avgif(OccupancyPct, not(Cur)) | extend Kpi = "Occupancy", Unit = "pct", Target = 80.0, Better = "up", Order = 1),
  (k | summarize Actual = sumif(RoomRevenueQar, Cur) / sumif(RoomsSold, Cur), Previous = sumif(RoomRevenueQar, not(Cur)) / sumif(RoomsSold, not(Cur)) | extend Kpi = "Average daily rate", Unit = "qar", Target = 1150.0, Better = "up", Order = 2),
  (k | summarize Actual = avgif(RevParQar, Cur), Previous = avgif(RevParQar, not(Cur)) | extend Kpi = "RevPAR", Unit = "qar", Target = 920.0, Better = "up", Order = 3),
  (f | summarize Actual = avgif(Csat, Cur), Previous = avgif(Csat, not(Cur)) | extend Kpi = "Guest satisfaction (CSAT)", Unit = "csat", Target = 4.4, Better = "up", Order = 4),
  (f | summarize Actual = 100.0 * (countif(Cur and Nps >= 9) - countif(Cur and Nps <= 6)) / countif(Cur), Previous = 100.0 * (countif(not(Cur) and Nps >= 9) - countif(not(Cur) and Nps <= 6)) / countif(not(Cur)) | extend Kpi = "Net promoter score", Unit = "int", Target = 45.0, Better = "up", Order = 5),
  (c | summarize Actual = 100.0 * countif(Cur and Handoffs == 0) / countif(Cur), Previous = 100.0 * countif(not(Cur) and Handoffs == 0) / countif(not(Cur)) | extend Kpi = "Guest conversations the AI resolves", Unit = "pct", Target = 70.0, Better = "up", Order = 6),
  (m | where Status == "completed" | summarize Actual = 100.0 * countif(Cur and DurationMin <= Sla) / countif(Cur), Previous = 100.0 * countif(not(Cur) and DurationMin <= Sla) / countif(not(Cur)) | extend Kpi = "Missions within their SLA", Unit = "pct", Target = 90.0, Better = "up", Order = 7),
  (m | summarize Actual = 100.0 * countif(Cur and Status == "completed") / countif(Cur), Previous = 100.0 * countif(not(Cur) and Status == "completed") / countif(not(Cur)) | extend Kpi = "Missions completed", Unit = "pct", Target = 95.0, Better = "up", Order = 8),
  (h | summarize Actual = avgif(TurnaroundMin, Cur), Previous = avgif(TurnaroundMin, not(Cur)) | extend Kpi = "Room turnaround (minutes)", Unit = "min", Target = 60.0, Better = "down", Order = 9),
  (k | summarize Actual = 100.0 * sumif(SelfCheckIns, Cur) / sumif(Arrivals, Cur), Previous = 100.0 * sumif(SelfCheckIns, not(Cur)) / sumif(Arrivals, not(Cur)) | extend Kpi = "Arrivals using the passport kiosk", Unit = "pct", Target = 30.0, Better = "up", Order = 10),
  (w | summarize Actual = sumif(AiHoursReturned, Cur) / days, Previous = iff(countif(not(Cur)) > 0, sumif(AiHoursReturned, not(Cur)) / days, real(null)) | extend Kpi = "Staff hours returned a day (value rules)", Unit = "num1", Target = 8.0, Better = "up", Order = 11),
  (k | summarize Actual = sumif(EnergyKwh, Cur) / sumif(RoomsSold, Cur), Previous = sumif(EnergyKwh, not(Cur)) / sumif(RoomsSold, not(Cur)) | extend Kpi = "Energy per occupied room (kWh)", Unit = "num1", Target = 160.0, Better = "down", Order = 12),
  (pr | summarize Actual = 100.0 * countif(Cur and MatchResult == "Full match") / countif(Cur), Previous = 100.0 * countif(not(Cur) and MatchResult == "Full match") / countif(not(Cur)) | extend Kpi = "Invoices matched first time", Unit = "pct", Target = 95.0, Better = "up", Order = 13),
  (i | summarize Actual = 100.0 * countif(Cur and Ok) / countif(Cur), Previous = 100.0 * countif(not(Cur) and Ok) / countif(not(Cur)) | extend Kpi = "Integration calls that succeed", Unit = "pct2", Target = 99.5, Better = "up", Order = 14)
| order by Order asc
| project Kpi, Actual, Target, Previous, Unit, Better`, { span: 2 }),
      V("revpar", "RevPAR and occupancy", "combo", `${KPIS}
| summarize Occupancy = round(avg(OccupancyPct), 1), RevPAR = round(avg(RevParQar), 0) by Day = bin(Date, _grain)
| order by Day asc`, { x: "Day", bars: ["Occupancy"], lines: ["RevPAR"], formats: { Occupancy: "pct", RevPAR: "qar" } }),
      V("trend", "Net promoter score and AI resolution", "line", `let c = ${inPeriod("HotelConversations", 'Channel != "agent"')} | summarize Resolved = round(100.0 * countif(Handoffs == 0) / count(), 1) by Day = ${DAY};
${inPeriod("HotelFeedback")}
| summarize NPS = round(100.0 * (countif(Nps >= 9) - countif(Nps <= 6)) / count(), 0) by Day = ${DAY}
| join kind=inner c on Day
| project Day, NPS, Resolved
| order by Day asc`, { x: "Day", y: ["NPS", "Resolved"], format: "int", labels: { Resolved: "Resolved by AI (%)", NPS: "Net promoter score" } }),
    ],
  },

  // ---------------- Revenue & finance ----------------
  {
    id: "room-revenue",
    group: "finance",
    title: "Room revenue, ADR and RevPAR",
    audience: "Revenue manager",
    summary: "Room revenue, average daily rate and revenue per available room, by day, room type and day of the week.",
    icon: "bed",
    kpis: {
      kql: `${KPIS_PREV}
| summarize RoomRevenue = sumif(RoomRevenueQar, Cur), RoomRevenue_prev = sumif(RoomRevenueQar, not(Cur)),
    Adr = sumif(RoomRevenueQar, Cur) / sumif(RoomsSold, Cur), Adr_prev = sumif(RoomRevenueQar, not(Cur)) / sumif(RoomsSold, not(Cur)),
    RevPar = avgif(RevParQar, Cur), RevPar_prev = avgif(RevParQar, not(Cur)),
    Occupancy = avgif(OccupancyPct, Cur), Occupancy_prev = avgif(OccupancyPct, not(Cur)),
    Nights = sumif(RoomsSold, Cur), Nights_prev = sumif(RoomsSold, not(Cur))`,
      tiles: [tile("RoomRevenue", "Room revenue", "qar"), tile("Adr", "Average daily rate", "qar"), tile("RevPar", "RevPAR", "qar"), tile("Occupancy", "Occupancy", "pct"), tile("Nights", "Room nights sold", "int")],
    },
    visuals: [
      V("adr", "Average rate and RevPAR", "line", `${KPIS}
| summarize ADR = round(sum(RoomRevenueQar) / sum(RoomsSold), 0), RevPAR = round(avg(RevParQar), 0) by Day = bin(Date, _grain)
| order by Day asc`, { x: "Day", y: ["ADR", "RevPAR"], format: "qar", labels: { ADR: "Average daily rate" } }),
      V("revenue", "Room revenue", "column", `${KPIS}
| summarize Revenue = sum(RoomRevenueQar) by Day = bin(Date, _grain)
| order by Day asc`, { x: "Day", y: ["Revenue"], format: "qar" }),
      V("type-rate", "Average rate by room type", "bar", `${inPeriod("HotelPostings", 'Category == "Room"')}
| summarize Rate = round(sum(AmountQar) / sum(Postings), 0) by RoomType
| order by Rate desc`, { x: "RoomType", y: ["Rate"], format: "qar", labels: { Rate: "Average rate" } }),
      V("type-nights", "Room nights by room type", "donut", `${inPeriod("HotelPostings", 'Category == "Room"')}
| summarize Nights = sum(Postings) by RoomType
| order by Nights desc`, { x: "RoomType", y: ["Nights"], format: "int" }),
      V("weekday", "Day of the week", "combo", `${KPIS}
| extend D = toint(dayofweek(Date) / 1d)
| summarize Occupancy = round(avg(OccupancyPct), 1), ADR = round(sum(RoomRevenueQar) / sum(RoomsSold), 0) by D
| extend Weekday = case(D == 0, "Sun", D == 1, "Mon", D == 2, "Tue", D == 3, "Wed", D == 4, "Thu", D == 5, "Fri", "Sat")
| order by D asc
| project Weekday, Occupancy, ADR`, { x: "Weekday", bars: ["Occupancy"], lines: ["ADR"], formats: { Occupancy: "pct", ADR: "qar" }, labels: { ADR: "Average rate" } }),
    ],
  },
  {
    id: "channels",
    group: "finance",
    title: "Booking channels and booking window",
    audience: "Revenue and sales",
    summary: "Where the period's guests booked: channel mix, room revenue by channel, how far ahead they booked, cancellations and no-shows, and their nationalities. Bookings are counted by arrival date.",
    icon: "split",
    kpis: {
      kql: `let b = ${ARRIVALS_PREV};
let c = b | where Event == "created";
print
  ${pair("Bookings", "c", "count()")},
  ${pair("Nights", "c", "sum(Nights)")},
  ${pair("Value", "c", "sum(TotalQar)")},
  ${pair("Lead", "c", "avg((CheckIn - Timestamp) / 1d)")},
  ${pair("Direct", "c", share(`Channel in (${DIRECT})`))},
  ${pair("Cancelled", "b", '100.0 * countif(Event == "cancelled") / countif(Event == "created")')}`,
      tiles: [tile("Bookings", "Bookings arriving", "int"), tile("Nights", "Room nights booked", "int"), tile("Value", "Value booked", "qar"), tile("Lead", "Average lead time", "days"), tile("Direct", "Booked direct", "pct"), tile("Cancelled", "Cancellation rate", "pct", { better: "down" })],
    },
    visuals: [
      V("mix", "Bookings by channel", "donut", `${ARRIVALS('Event == "created"')}
| summarize Bookings = count() by Channel
| order by Bookings desc`, { x: "Channel", y: ["Bookings"], format: "int" }),
      V("revenue", "Room revenue by channel", "bar", `${inPeriod("HotelPostings", 'Category == "Room" and Channel != ""')}
| summarize Revenue = sum(AmountQar) by Channel
| order by Revenue desc`, { x: "Channel", y: ["Revenue"], format: "qar" }),
      V("arrivals", "Arrivals by booking channel", "stacked", `${ARRIVALS('Event == "created"')}
| summarize Bookings = count() by Day = bin(CheckIn, _grain), Channel
| order by Day asc`, { x: "Day", long: { series: "Channel", value: "Bookings" }, format: "int", span: 2 }),
      V("window", "How far ahead guests book", "column", `${ARRIVALS('Event == "created"')}
| extend Lead = (CheckIn - Timestamp) / 1d
| extend Window = case(Lead < 1, "Same day", Lead < 4, "1-3 days", Lead < 8, "4-7 days", Lead < 15, "8-14 days", Lead < 31, "15-30 days", "31 days or more"), Order = case(Lead < 1, 1, Lead < 4, 2, Lead < 8, 3, Lead < 15, 4, Lead < 31, 5, 6)
| summarize Bookings = count() by Window, Order
| order by Order asc
| project Window, Bookings`, { x: "Window", y: ["Bookings"], format: "int" }),
      V("performance", "Channel performance", "table", `${ARRIVALS()}
| summarize Bookings = countif(Event == "created"), Nights = sumif(Nights, Event == "created"), Value = sumif(TotalQar, Event == "created"), LeadDays = round(avgif((CheckIn - Timestamp) / 1d, Event == "created"), 1), Cancelled = countif(Event == "cancelled"), NoShows = countif(Event == "no_show") by Channel
| extend CancelRate = round(100.0 * Cancelled / Bookings, 1)
| order by Value desc`, { formats: { Bookings: "int", Nights: "int", Value: "qar", LeadDays: "num1", Cancelled: "int", NoShows: "int", CancelRate: "pct" }, labels: { LeadDays: "Lead time (days)", NoShows: "No-shows", CancelRate: "Cancellation rate" }, span: 2 }),
      V("nationality", "Top nationalities", "bar", `${ARRIVALS('Event == "created"')}
| summarize Bookings = count() by Nationality
| top 10 by Bookings desc`, { x: "Nationality", y: ["Bookings"], format: "int", map: { Nationality: COUNTRY } }),
    ],
  },
  {
    id: "ancillary",
    group: "finance",
    title: "Food, spa, transfers and other extras",
    audience: "F&B and spa directors",
    summary: "Revenue beyond the room: each outlet, average checks, spend per occupied room and the share booked through the AI agents.",
    icon: "utensils",
    kpis: {
      kql: `let p = ${withPrev("HotelPostings", 'Kind == "charge" and Category in ("Food & beverage", "Spa", "Transfer", "Minibar & laundry", "Events")')};
let k = ${KPIS_PREV};
print
  ${pair("Ancillary", "p", "sum(AmountQar)")},
  PerRoom = toscalar(p | where Cur | summarize sum(AmountQar)) / toscalar(k | where Cur | summarize sum(RoomsSold)), PerRoom_prev = toscalar(p | where not(Cur) | summarize sum(AmountQar)) / toscalar(k | where not(Cur) | summarize sum(RoomsSold)),
  ${pair("Fnb", "p", "sum(AmountQar)", 'Category == "Food & beverage"')},
  ${pair("Spa", "p", "sum(AmountQar)", 'Category == "Spa"')},
  ${pair("ByAi", "p", "sum(AmountQar)", 'PostedBy == "AI agent"')},
  ${pair("AiShare", "p", '100.0 * sumif(AmountQar, PostedBy == "AI agent") / sum(AmountQar)')}`,
      tiles: [tile("Ancillary", "Revenue beyond rooms", "qar"), tile("PerRoom", "Per occupied room", "qar"), tile("Fnb", "Food and beverage", "qar"), tile("Spa", "Sidra Spa", "qar"), tile("ByAi", "Booked through the AI agents", "qar", { hint: "Attributed revenue, not counted as AI value" }), tile("AiShare", "Share booked through AI", "pct")],
    },
    visuals: [
      V("outlets", "Revenue by outlet", "bar", `${inPeriod("HotelPostings", 'Kind == "charge" and not(Category in ("Room", "Upgrade", "Late check-out", "No-show"))')}
| summarize Revenue = sum(AmountQar) by Outlet
| order by Revenue desc`, { x: "Outlet", y: ["Revenue"], format: "qar" }),
      V("daily", "Revenue beyond rooms by day", "stacked", `${inPeriod("HotelPostings", 'Kind == "charge" and Category in ("Food & beverage", "Spa", "Transfer", "Minibar & laundry", "Events")')}
| summarize Revenue = sum(AmountQar) by Day = ${DAY}, Category
| order by Day asc`, { x: "Day", long: { series: "Category", value: "Revenue" }, format: "qar", span: 2 }),
      V("via", "Booked through the AI agents, by outlet", "stacked", `${inPeriod("HotelPostings", 'Kind == "charge" and Category in ("Food & beverage", "Spa", "Transfer", "Minibar & laundry")')}
| summarize Revenue = sum(AmountQar) by Outlet, Via = iff(PostedBy == "AI agent", "AI agents", "Outlets and front desk")
| order by Outlet asc`, { x: "Outlet", long: { series: "Via", value: "Revenue" }, format: "qar", order: ["AI agents", "Outlets and front desk"] }),
      V("checks", "Average check by outlet", "table", `${inPeriod("HotelPostings", 'Kind == "charge" and Category in ("Food & beverage", "Spa", "Transfer", "Minibar & laundry")')}
| summarize Checks = sum(Postings), Revenue = sum(AmountQar), ByAi = sumif(AmountQar, PostedBy == "AI agent") by Outlet
| extend AverageCheck = round(Revenue / Checks, 0), AiShare = round(100.0 * ByAi / Revenue, 1)
| project Outlet, Checks, Revenue, AverageCheck, AiShare
| order by Revenue desc`, { formats: { Checks: "int", Revenue: "qar", AverageCheck: "qar", AiShare: "pct" }, labels: { AverageCheck: "Average check", AiShare: "Booked via AI" } }),
      V("share", "Share booked through the AI agents", "line", `${inPeriod("HotelPostings", 'Kind == "charge" and Category in ("Food & beverage", "Spa", "Transfer", "Minibar & laundry")')}
| summarize AiShare = round(100.0 * sumif(AmountQar, PostedBy == "AI agent") / sum(AmountQar), 1) by Day = ${DAY}
| order by Day asc`, { x: "Day", y: ["AiShare"], format: "pct", labels: { AiShare: "Booked via AI" } }),
    ],
  },
  {
    id: "recovery",
    group: "finance",
    title: "Late check-out, no-show and resale recovery",
    audience: "Front office and finance",
    summary: "Revenue the agents recovered: late check-out fees, no-show charges under the guarantee policy and released rooms resold from the waitlist, and the value rules behind them.",
    icon: "rotate",
    kpis: {
      kql: `let p = ${withPrev("HotelPostings")};
let m = ${withPrev("HotelMissions")};
print
  ${pair("LateFees", "p", "sum(AmountQar)", 'Category == "Late check-out"')},
  ${pair("NoShows", "p", "sum(AmountQar)", 'Category == "No-show"')},
  ${pair("Resold", "p", "sum(AmountQar)", 'Category == "Room" and PostedBy == "AI agent"')},
  ${pair("Recovered", "p", "sum(AmountQar)", '(Category in ("Late check-out", "No-show") or (Category == "Room" and PostedBy == "AI agent"))')},
  ${pair("Overdue", "m", "count()", 'Type == "late_arrival"')},
  ${pair("LateOuts", "m", "count()", 'Type == "late_checkout"')}`,
      tiles: [tile("Recovered", "Revenue recovered", "qar", { gold: true }), tile("LateFees", "Late check-out fees", "qar"), tile("NoShows", "No-show charges", "qar"), tile("Resold", "Rooms resold from the waitlist", "qar"), tile("Overdue", "Overdue arrivals followed up", "int"), tile("LateOuts", "Overdue check-outs settled", "int"), valueTile("protected", "Value counted (value rules)", (v) => (v.categories.find((c) => c.key === "revenue")?.subtotal ?? 0) + (v.categories.find((c) => c.key === "protected")?.subtotal ?? 0), { hint: "Revenue generated + protected, expected basis" })],
    },
    visuals: [
      V("recovered", "Recovered revenue by type", "stacked", `${inPeriod("HotelPostings", '(Category in ("Late check-out", "No-show") or (Category == "Room" and PostedBy == "AI agent"))')}
| extend Kind = case(Category == "Late check-out", "Late check-out fees", Category == "No-show", "No-show charges", "Rooms resold")
| summarize Revenue = sum(AmountQar) by Day = ${DAY}, Kind
| order by Day asc`, { x: "Day", long: { series: "Kind", value: "Revenue" }, format: "qar", span: 2 }),
      V("tiers", "Late check-outs by loyalty tier", "stacked", `${inPeriod("HotelMissions", 'Type == "late_checkout" and Status == "completed"')}
| summarize Guests = count() by Tier = GuestTier, Outcome = iff(GuestTier == "Member", "Fee charged", "Complimentary (loyalty benefit)")
| order by Tier asc`, { x: "Tier", long: { series: "Outcome", value: "Guests" }, format: "int", order: ["Fee charged", "Complimentary (loyalty benefit)"] }),
      V("noshow", "No-shows by booking channel", "bar", `${inPeriod("HotelBookings", 'Event == "no_show"')}
| summarize NoShows = count() by Channel
| order by NoShows desc`, { x: "Channel", y: ["NoShows"], format: "int", labels: { NoShows: "No-shows" } }),
      valueLines(["revenue", "protected"], "What the value rules count"),
      V("recent", "Latest recoveries", "table", `${inPeriod("HotelPostings", '(Category in ("Late check-out", "No-show") or (Category == "Room" and PostedBy == "AI agent"))')}
| top 15 by Timestamp desc
| project Timestamp, Kind = Category, AmountQar, Agent = _agent(Agent), Reference = iff(MissionId != "", MissionId, BookingRef)`, { formats: { AmountQar: "qar" }, labels: { AmountQar: "Amount" } }),
    ],
    agents: true,
  },
  {
    id: "ai-cost-value",
    group: "finance",
    title: "AI cost against the value it creates",
    audience: "Finance, CIO",
    summary: "What running the AI costs (model tokens and voice minutes) against the value it creates, by the same rules every screen uses, with the return on each riyal.",
    icon: "scale",
    kpis: {
      kql: `let u = ${withPrev("HotelAiUsage")};
print
  ${pair("Tokens", "u", "(sum(TokensIn) + sum(TokensOut)) / 1e6")},
  ${pair("Requests", "u", "sum(Requests)")}`,
      tiles: [valueTile("created", "Value created", (v) => v.created), valueTile("cost", "AI running cost", (v) => v.cost, { better: "down" }), valueTile("net", "Net value", (v) => v.total, { gold: true }), valueTile("roi", "Value per QAR of AI cost", (v) => v.sanity?.valuePerQarOfCost, { format: "x" }), valueTile("year", "At this pace, a year", (v) => v.perYear), tile("Tokens", "AI tokens (millions)", "num1", { better: "neutral" })],
    },
    visuals: [
      VALUE_DAILY,
      VALUE_BY_CATEGORY,
      V("cost-service", "AI cost by service (QAR)", "donut", `${inPeriod("HotelAiUsage", "CostQar > 0")}
| summarize Cost = round(sum(CostQar), 0) by Service
| order by Cost desc`, { x: "Service", y: ["Cost"], format: "qar" }),
      V("tokens", "Tokens by day (millions)", "stacked", `${inPeriod("HotelAiUsage", "TokensIn + TokensOut > 0")}
| summarize Tokens = round((sum(TokensIn) + sum(TokensOut)) / 1e6, 2) by Day = ${DAY}, Service
| order by Day asc`, { x: "Day", long: { series: "Service", value: "Tokens" }, format: "num1" }),
      valueLines(null),
    ],
  },
  {
    id: "procurement",
    group: "finance",
    title: "Purchasing: orders, approvals and invoices",
    audience: "Finance and procurement",
    summary: "Purchase orders by category and supplier, how they were approved, who raised them, and how fast and cleanly invoices matched their orders.",
    icon: "receipt",
    kpis: {
      kql: `let d = ${withPrev("HotelProcurement")};
let po = d | where Kind == "purchase_order";
let inv = d | where Kind == "invoice";
print
  ${pair("Orders", "po", "count()")},
  ${pair("Spend", "po", "sum(AmountQar)", 'Status == "approved"')},
  ${pair("ByAi", "po", share('HandledBy == "AI agent"'))},
  ${pair("Policy", "po", share('Approval startswith "Auto" or Approval startswith "Pre-approved"'))},
  ${pair("FirstTime", "inv", share('MatchResult == "Full match"'))},
  ${pair("CycleAi", "inv", "avg(CycleHours)", 'HandledBy == "AI agent"')},
  CycleTeam = toscalar(inv | where Cur and HandledBy != "AI agent" | summarize avg(CycleHours))`,
      tiles: [tile("Orders", "Purchase orders", "int"), tile("Spend", "Spend approved", "qar"), tile("ByAi", "Raised by the finance agent", "pct"), tile("Policy", "Approved by policy or contract", "pct"), tile("FirstTime", "Invoices matched first time", "pct"), tile("CycleAi", "Invoice approval by AI", "hours", { better: "down", sub: "CycleTeam", subLabel: "accounts payable" })],
    },
    visuals: [
      V("category", "Spend by category", "bar", `${inPeriod("HotelProcurement", 'Kind == "purchase_order" and Status == "approved"')}
| summarize Spend = sum(AmountQar) by Category
| order by Spend desc`, { x: "Category", y: ["Spend"], format: "qar" }),
      V("route", "How orders were approved", "donut", `${inPeriod("HotelProcurement", 'Kind == "purchase_order"')}
| extend Route = case(Approval startswith "Auto", "By policy (below the limit)", Approval startswith "Pre-approved", "Maintenance contract", Approval startswith "Finance Manager", "Finance Manager", Approval startswith "Rejected", "Rejected", Approval)
| summarize Orders = count() by Route
| order by Orders desc`, { x: "Route", y: ["Orders"], format: "int" }),
      V("raised", "Orders by who raised them", "stacked", `${inPeriod("HotelProcurement", 'Kind == "purchase_order"')}
| summarize Orders = count() by Day = ${DAY}, HandledBy
| order by Day asc`, { x: "Day", long: { series: "HandledBy", value: "Orders" }, format: "int" }),
      V("cycle", "Invoice approval time (hours)", "bar", `${inPeriod("HotelProcurement", 'Kind == "invoice"')}
| summarize Hours = round(avg(CycleHours), 2), Invoices = count() by HandledBy
| order by Hours asc`, { x: "HandledBy", y: ["Hours"], format: "hours" }),
      V("suppliers", "Top suppliers", "table", `${inPeriod("HotelProcurement")}
| summarize Orders = countif(Kind == "purchase_order"), Spend = sumif(AmountQar, Kind == "purchase_order" and Status == "approved"), Invoices = countif(Kind == "invoice"), Exceptions = countif(Kind == "invoice" and MatchResult != "Full match") by Supplier
| top 12 by Spend desc`, { formats: { Orders: "int", Spend: "qar", Invoices: "int", Exceptions: "int" } }),
      V("exceptions", "Invoice exceptions", "table", `${inPeriod("HotelProcurement", 'Kind == "invoice" and MatchResult != "Full match"')}
| top 12 by Timestamp desc
| project Timestamp, Supplier, MatchResult, AmountQar, Status, PoNumber`, { formats: { AmountQar: "qar" }, labels: { AmountQar: "Amount", MatchResult: "Problem", PoNumber: "Order" } }),
    ],
  },

  // ---------------- Front office & guests ----------------
  {
    id: "arrivals",
    group: "guests",
    title: "Arrivals, departures and check-in",
    audience: "Front office manager",
    summary: "Who arrived and left, how they checked in (passport kiosk or desk), when guests arrive, VIPs, no-shows and why the kiosk referred a guest to the desk.",
    icon: "door",
    kpis: {
      kql: `let k = ${KPIS_PREV};
let ci = ${withPrev("HotelCheckIns")};
let b = ${withPrev("HotelBookings")};
print
  ${pair("Arrivals", "k", "sum(Arrivals)")},
  ${pair("Departures", "k", "sum(Departures)")},
  ${pair("SelfShare", "k", "100.0 * sum(SelfCheckIns) / sum(Arrivals)")},
  ${pair("KioskSec", "ci", "avg(DurationSec)", 'Method startswith "Passport" and Result == "checked_in"')},
  DeskSec = toscalar(ci | where Cur and Method == "Front desk" | summarize avg(DurationSec)),
  ${pair("NoShows", "b", "count()", 'Event == "no_show"')},
  ${pair("Vip", "ci", "count()", 'Tier == "Platinum"')}`,
      tiles: [tile("Arrivals", "Arrivals", "int"), tile("Departures", "Departures", "int"), tile("SelfShare", "Checked in at the passport kiosk", "pct"), tile("KioskSec", "Kiosk check-in time", "duration", { better: "down", sub: "DeskSec", subLabel: "at the desk", subFormat: "duration" }), tile("NoShows", "No-shows", "int", { better: "down" }), tile("Vip", "Platinum arrivals", "int")],
    },
    visuals: [
      V("flow", "Arrivals and departures", "line", `${KPIS}
| summarize Arrivals = sum(Arrivals), Departures = sum(Departures) by Day = bin(Date, _grain)
| order by Day asc`, { x: "Day", y: ["Arrivals", "Departures"], format: "int" }),
      V("method", "How guests checked in", "stacked", `${inPeriod("HotelCheckIns")}
| extend How = case(Method startswith "Passport" and Result == "checked_in", "Passport kiosk (lobby avatar)", Method startswith "Passport", "Kiosk, referred to the desk", "Front desk")
| summarize Arrivals = count() by Day = ${DAY}, How
| order by Day asc`, { x: "Day", long: { series: "How", value: "Arrivals" }, format: "int", order: ["Passport kiosk (lobby avatar)", "Kiosk, referred to the desk", "Front desk"] }),
      V("hours", "When guests arrive", "heatmap", `${inPeriod("HotelCheckIns")}
| summarize Arrivals = count() by Weekday = ${WEEKDAY}, Hour = ${HOUR}`, { x: "Hour", yAxis: "Weekday", value: "Arrivals", format: "int", span: 2 }),
      V("referrals", "Why the kiosk sent a guest to the desk", "bar", `${inPeriod("HotelCheckIns", 'Result == "referred"')}
| summarize Guests = count() by Reason
| order by Guests desc`, { x: "Reason", y: ["Guests"], format: "int" }),
      V("tiers", "Arrivals by loyalty tier", "donut", `${inPeriod("HotelCheckIns")}
| summarize Arrivals = count() by Tier
| order by Arrivals desc`, { x: "Tier", y: ["Arrivals"], format: "int" }),
      V("nationality", "Arrivals by nationality", "bar", `${inPeriod("HotelCheckIns")}
| summarize Arrivals = count() by Nationality
| top 10 by Arrivals desc`, { x: "Nationality", y: ["Arrivals"], format: "int", map: { Nationality: COUNTRY } }),
    ],
  },
  {
    id: "satisfaction",
    group: "guests",
    title: "Guest satisfaction: CSAT and NPS",
    audience: "Guest relations",
    summary: "How guests rated their stay after check-out, by room type, nationality and survey channel, what they talked about and how many unhappy guests were won back.",
    icon: "smile",
    kpis: {
      kql: `let f = ${withPrev("HotelFeedback")};
let k = ${KPIS_PREV};
let c = ${withPrev("HotelConversations", 'Channel != "agent"')};
print
  ${pair("Csat", "f", "avg(Csat)")},
  ${pair("Nps", "f", "100.0 * (countif(Nps >= 9) - countif(Nps <= 6)) / count()")},
  ${pair("Responses", "f", "count()")},
  Rate = 100.0 * toscalar(f | where Cur | count) / toscalar(k | where Cur | summarize sum(Departures)), Rate_prev = 100.0 * toscalar(f | where not(Cur) | count) / toscalar(k | where not(Cur) | summarize sum(Departures)),
  ${pair("Recovered", "f", share("Recovered"), 'NpsGroup == "Detractor"')},
  ${pair("Positive", "c", share('Sentiment == "positive"'))}`,
      tiles: [tile("Csat", "CSAT (1-5)", "csat"), tile("Nps", "Net promoter score", "int"), tile("Responses", "Survey responses", "int"), tile("Rate", "Response rate", "pct"), tile("Recovered", "Unhappy guests won back", "pct"), tile("Positive", "Positive in conversations", "pct")],
    },
    visuals: [
      V("trend", "CSAT and NPS", "combo", `${inPeriod("HotelFeedback")}
| summarize NPS = round(100.0 * (countif(Nps >= 9) - countif(Nps <= 6)) / count(), 0), CSAT = round(avg(Csat), 2) by Day = ${DAY}
| order by Day asc`, { x: "Day", bars: ["NPS"], lines: ["CSAT"], formats: { NPS: "int", CSAT: "csat" }, labels: { NPS: "Net promoter score", CSAT: "CSAT (1-5)" }, span: 2 }),
      V("rooms", "NPS by room type", "bar", `${inPeriod("HotelFeedback")}
| summarize NPS = round(100.0 * (countif(Nps >= 9) - countif(Nps <= 6)) / count(), 0), Responses = count() by RoomType
| order by NPS desc`, { x: "RoomType", y: ["NPS"], format: "int", labels: { NPS: "Net promoter score" } }),
      V("nationality", "NPS by nationality (most responses)", "bar", `${inPeriod("HotelFeedback")}
| summarize NPS = round(100.0 * (countif(Nps >= 9) - countif(Nps <= 6)) / count(), 0), Responses = count() by Nationality
| top 10 by Responses desc
| order by NPS desc`, { x: "Nationality", y: ["NPS"], format: "int", map: { Nationality: COUNTRY }, labels: { NPS: "Net promoter score" } }),
      V("themes", "What guests mention", "stacked", `${inPeriod("HotelFeedback")}
| mv-expand Theme = Themes to typeof(string)
| summarize Mentions = count() by Theme, Tone = iff(Csat >= 4, "Praise", "Complaint")
| top 14 by Mentions desc`, { x: "Theme", long: { series: "Tone", value: "Mentions" }, format: "int", order: ["Praise", "Complaint"], horizontal: true }),
      V("channels", "Survey channels", "table", `${inPeriod("HotelFeedback")}
| summarize Responses = count(), CSAT = round(avg(Csat), 2), NPS = round(100.0 * (countif(Nps >= 9) - countif(Nps <= 6)) / count(), 0) by SurveyChannel
| order by Responses desc`, { formats: { Responses: "int", CSAT: "csat", NPS: "int" }, labels: { SurveyChannel: "Survey channel" } }),
      V("groups", "Promoters, passives and detractors", "donut", `${inPeriod("HotelFeedback")}
| summarize Guests = count() by NpsGroup
| order by Guests desc`, { x: "NpsGroup", y: ["Guests"], format: "int" }),
    ],
  },
  {
    id: "conversations",
    group: "guests",
    title: "Conversations: channels, languages and sentiment",
    audience: "Guest experience",
    summary: "Every conversation the AI agents had (calls, the lobby avatar, WhatsApp, SMS): how many, in which language, how they felt, what about, and how many the AI resolved alone.",
    icon: "messages",
    kpis: {
      kql: `let c = ${withPrev("HotelConversations")};
let g = c | where Channel != "agent";
let v = c | where not(Channel in ${CHAT});
print
  ${pair("Conversations", "c", "count()")},
  ${pair("Resolved", "g", share("Handoffs == 0"))},
  ${pair("Minutes", "v", "avg(DurationSec) / 60.0")},
  ${pair("Positive", "g", share('Sentiment == "positive"'))},
  ${pair("Arabic", "g", share('Language has "Arabic"'))},
  ${pair("CallMinutes", "v", "sum(DurationSec) / 60.0")}`,
      tiles: [tile("Conversations", "Conversations", "int"), tile("Resolved", "Resolved without a hand-off", "pct"), tile("Minutes", "Average call length", "minutes", { better: "neutral" }), tile("Positive", "Positive sentiment", "pct"), tile("Arabic", "In Arabic", "pct", { better: "neutral" }), tile("CallMinutes", "Call minutes handled", "int")],
    },
    visuals: [
      V("channels", "Conversations by channel", "stacked", `${inPeriod("HotelConversations")}
| summarize Conversations = count() by Day = ${DAY}, Channel
| order by Day asc`, { x: "Day", long: { series: "Channel", value: "Conversations" }, format: "int", map: { Channel: TALK_CHANNEL }, span: 2 }),
      V("languages", "Languages", "donut", `${inPeriod("HotelConversations", 'Channel != "agent"')}
| summarize Conversations = count() by Language
| order by Conversations desc`, { x: "Language", y: ["Conversations"], format: "int", map: { Language: LANGUAGE } }),
      V("sentiment", "Sentiment by channel", "stacked", `${inPeriod("HotelConversations", 'Channel != "agent"')}
| summarize Conversations = count() by Channel, Sentiment
| order by Channel asc`, { x: "Channel", long: { series: "Sentiment", value: "Conversations" }, format: "int", order: ["positive", "neutral", "negative"], map: { Channel: TALK_CHANNEL }, horizontal: true }),
      V("topics", "What guests ask about", "bar", `${inPeriod("HotelConversations", 'Channel != "agent"')}
| mv-expand Topic = Topics to typeof(string)
| summarize Conversations = count() by Topic
| top 12 by Conversations desc`, { x: "Topic", y: ["Conversations"], format: "int" }),
      V("outcomes", "Outcomes", "bar", `${inPeriod("HotelConversations")}
| summarize Conversations = count() by Outcome
| order by Conversations desc`, { x: "Outcome", y: ["Conversations"], format: "int", map: { Outcome: OUTCOME } }),
      V("hours", "Busiest hours", "heatmap", `${inPeriod("HotelConversations")}
| summarize Conversations = count() by Weekday = ${WEEKDAY}, Hour = ${HOUR}`, { x: "Hour", yAxis: "Weekday", value: "Conversations", format: "int", span: 2 }),
    ],
  },

  // ---------------- Operations ----------------
  {
    id: "missions-sla",
    group: "operations",
    title: "Missions and service levels",
    audience: "Operations director",
    summary: "The multi-agent missions by type, outcome and lead agent, how long each kind takes against its service level, the approvals they needed and the hand-offs to people.",
    icon: "workflow",
    agents: true,
    kpis: {
      kql: `let m = ${withPrev("HotelMissions")} | extend Sla = ${slaCase};
let e = ${withPrev("HotelMissionEvents")};
let c = ${withPrev("HotelConversations", 'Channel != "agent"')};
print
  ${pair("Missions", "m", "count()")},
  ${pair("Completed", "m", share('Status == "completed"'))},
  ${pair("Median", "m", "percentile(DurationMin, 50)", 'Status == "completed"')},
  ${pair("WithinSla", "m", share("DurationMin <= Sla"), 'Status == "completed"')},
  ${pair("Approvals", "e", "count()", 'Step == "approval" and StepStatus == "done"')},
  ${pair("Handoffs", "c", "sum(Handoffs)")}`,
      tiles: [tile("Missions", "Missions", "int"), tile("Completed", "Completed", "pct"), tile("Median", "Median time to resolve", "minutes", { better: "down" }), tile("WithinSla", "Within their SLA", "pct"), tile("Approvals", "Manager approvals", "int", { better: "neutral" }), tile("Handoffs", "Hand-offs to people", "int", { better: "neutral" })],
    },
    visuals: [
      V("types", "Missions by type and outcome", "stacked", `${inPeriod("HotelMissions")}
| summarize Missions = count() by Label, Status
| order by Label asc`, { x: "Label", long: { series: "Status", value: "Missions" }, format: "int", order: ["completed", "cancelled", "rejected"], horizontal: true, span: 2 }),
      V("speed", "Time to resolve by type (minutes)", "bar", `${inPeriod("HotelMissions", 'Status == "completed" and Type != "facility_maintenance"')}
| summarize P50 = round(percentile(DurationMin, 50), 1), P90 = round(percentile(DurationMin, 90), 1) by Label
| order by P50 asc`, { x: "Label", y: ["P50", "P90"], format: "minutes", labels: { P50: "Median", P90: "9 in 10 within" } }),
      V("sla", "Missions within their SLA", "line", `${inPeriod("HotelMissions", 'Status == "completed"')}
| extend Sla = ${slaCase}
| summarize WithinSla = round(100.0 * countif(DurationMin <= Sla) / count(), 1) by Day = ${DAY}
| order by Day asc`, { x: "Day", y: ["WithinSla"], format: "pct", labels: { WithinSla: "Within SLA" } }),
      V("leads", "Missions by lead agent", "donut", `${inPeriod("HotelMissions")}
| summarize Missions = count() by Agent = _agent(Lead)
| order by Missions desc`, { x: "Agent", y: ["Missions"], format: "int" }),
      V("table", "Mission types", "table", `let e = ${inPeriod("HotelMissionEvents", 'Step == "approval" and StepStatus == "done"')} | summarize Approvals = dcount(MissionId) by Type;
${inPeriod("HotelMissions")}
| extend Sla = ${slaCase}
| summarize Missions = count(), Completed = round(100.0 * countif(Status == "completed") / count(), 1), Median = round(percentile(DurationMin, 50), 1), WithinSla = round(100.0 * countif(Status == "completed" and DurationMin <= Sla) / countif(Status == "completed"), 1), Calls = sum(Calls), Emails = sum(Emails) by Type, Label
| join kind=leftouter e on Type
| extend Target = ${slaCase}
| project Label, Missions, Completed, Median, Target, WithinSla, Approvals = coalesce(Approvals, 0), Calls, Emails
| order by Missions desc`, { formats: { Missions: "int", Completed: "pct", Median: "minutes", Target: "minutes", WithinSla: "pct", Approvals: "int", Calls: "int", Emails: "int" }, labels: { Label: "Mission", Median: "Median time", Target: "Target time", WithinSla: "Within target" }, span: 2 }),
    ],
  },
  {
    id: "housekeeping",
    group: "operations",
    title: "Housekeeping and room readiness",
    audience: "Executive housekeeper",
    summary: "How fast vacated rooms are ready again (check-out to inspected), the rooms the AI put first, cleaning times by room type, inspections and each attendant's work.",
    icon: "sparkles",
    kpis: {
      kql: `let h = ${withPrev("HotelHousekeeping")};
let d = h | where TaskType == "Departure clean";
print
  ${pair("Turned", "d", "count()")},
  ${pair("Turnaround", "d", "avg(TurnaroundMin)")},
  ${pair("Within", "d", share("TurnaroundMin <= 60"))},
  ${pair("Passed", "d", share('Inspection == "Passed"'))},
  ${pair("AiPriority", "d", share('Trigger == "AI priority"'))},
  ${pair("Tasks", "h", "count()")}`,
      tiles: [tile("Turned", "Rooms turned", "int"), tile("Turnaround", "Average turnaround", "minutes", { better: "down" }), tile("Within", "Ready within an hour", "pct"), tile("Passed", "Passed inspection first time", "pct"), tile("AiPriority", "Rooms the AI put first", "pct"), tile("Tasks", "Housekeeping tasks", "int")],
    },
    visuals: [
      V("turnaround", "Turnaround: rooms the AI put first against the schedule", "line", `${inPeriod("HotelHousekeeping", 'TaskType == "Departure clean"')}
| summarize Minutes = round(avg(TurnaroundMin), 1) by Day = ${DAY}, Trigger
| order by Day asc`, { x: "Day", long: { series: "Trigger", value: "Minutes" }, format: "minutes", span: 2 }),
      V("tasks", "Tasks by type", "stacked", `${inPeriod("HotelHousekeeping")}
| summarize Tasks = count() by Day = ${DAY}, TaskType
| order by Day asc`, { x: "Day", long: { series: "TaskType", value: "Tasks" }, format: "int" }),
      V("rooms", "Cleaning minutes by room type", "bar", `${inPeriod("HotelHousekeeping", 'TaskType in ("Departure clean", "Stay-over service")')}
| summarize Minutes = round(avg(DurationMin), 1) by RoomType, TaskType
| order by RoomType asc`, { x: "RoomType", long: { series: "TaskType", value: "Minutes" }, format: "minutes" }),
      V("spread", "How long rooms take to be ready", "column", `${inPeriod("HotelHousekeeping", 'TaskType == "Departure clean"')}
| extend Bucket = case(TurnaroundMin < 45, "Under 45 min", TurnaroundMin < 60, "45-60 min", TurnaroundMin < 75, "60-75 min", TurnaroundMin < 90, "75-90 min", "90 min or more")
| summarize Rooms = count() by Bucket
| extend Order = case(Bucket startswith "Under", 1, Bucket startswith "45", 2, Bucket startswith "60", 3, Bucket startswith "75", 4, 5)
| order by Order asc
| project Bucket, Rooms`, { x: "Bucket", y: ["Rooms"], format: "int" }),
      V("floors", "Turnaround by floor and weekday (minutes)", "heatmap", `${inPeriod("HotelHousekeeping", 'TaskType == "Departure clean"')}
| summarize Minutes = round(avg(TurnaroundMin), 0) by Floor, Weekday = ${WEEKDAY}`, { x: "Floor", yAxis: "Weekday", value: "Minutes", format: "int", lowIsGood: true, span: 2 }),
      V("attendants", "Attendants", "table", `${inPeriod("HotelHousekeeping")}
| summarize Tasks = count(), Departures = countif(TaskType == "Departure clean"), Turnaround = round(avgif(TurnaroundMin, TaskType == "Departure clean"), 1), Recleans = countif(Inspection == "Re-clean") by Attendant
| top 12 by Tasks desc`, { formats: { Tasks: "int", Departures: "int", Turnaround: "minutes", Recleans: "int" }, labels: { Departures: "Departure cleans", Recleans: "Re-cleans" }, span: 2 }),
    ],
  },
  {
    id: "maintenance",
    group: "operations",
    title: "Maintenance and predictive detections",
    audience: "Director of engineering",
    summary: "The AI's warnings from the building's sensors, how fast the agents acted on them, the work orders, the assets most at risk now and the failures avoided by the value rules.",
    icon: "wrench",
    agents: true,
    kpis: {
      kql: `let d = ${withPrev("HotelDetections")};
let m = ${withPrev("HotelMissions")};
let acted = d | where State in ("open", "in_progress") | order by DetectionId asc, Timestamp asc | serialize | extend Prev = prev(State), PrevAt = prev(Timestamp), PrevId = prev(DetectionId) | where State == "in_progress" and Prev == "open" and PrevId == DetectionId | extend Hours = (Timestamp - PrevAt) / 1h;
print
  ${pair("Raised", "d", "count()", 'State == "open"')},
  ${pair("Acted", "d", "count()", 'State in ("resolved", "scheduled")')},
  ${pair("WorkOrders", "m", "count()", 'Type in ("maintenance", "facility_maintenance") and Status == "completed"')},
  ${pair("Hours", "acted", "avg(Hours)")},
  ${pair("AtStake", "d", "sum(ValueQar)", 'State in ("resolved", "scheduled")')}`,
      tiles: [tile("Raised", "Sensor warnings raised", "int", { better: "neutral" }), tile("Acted", "Acted on", "int"), tile("WorkOrders", "Work orders completed", "int"), tile("Hours", "Hours from warning to action", "hours", { better: "down" }), valueTile("avoided", "Failures avoided (value rules)", (v) => v.categories.find((c) => c.key === "avoided")?.subtotal ?? 0, { hint: "1 in 2 warnings counted as a breakdown, less the fix" }), tile("AtStake", "At stake (the AI's estimate)", "qar", { hint: "Not counted as value", better: "neutral" })],
    },
    visuals: [
      V("categories", "Warnings by category", "stacked", `${inPeriod("HotelDetections", 'State in ("open", "resolved", "scheduled")')}
| summarize Warnings = count() by Category, Stage = iff(State == "open", "Raised", "Acted on")
| order by Category asc`, { x: "Category", long: { series: "Stage", value: "Warnings" }, format: "int", order: ["Raised", "Acted on"], horizontal: true }),
      V("severity", "Warnings by severity", "stacked", `${inPeriod("HotelDetections", 'State == "open"')}
| summarize Warnings = count() by Day = ${DAY}, Severity
| order by Day asc`, { x: "Day", long: { series: "Severity", value: "Warnings" }, format: "int", order: ["high", "medium", "low"] }),
      V("speed", "Hours from warning to action", "bar", `${inPeriod("HotelDetections", 'State in ("open", "in_progress")')}
| order by DetectionId asc, Timestamp asc
| serialize
| extend Prev = prev(State), PrevAt = prev(Timestamp), PrevId = prev(DetectionId)
| where State == "in_progress" and Prev == "open" and PrevId == DetectionId
| summarize Hours = round(avg((Timestamp - PrevAt) / 1h), 2) by Category
| order by Hours asc`, { x: "Category", y: ["Hours"], format: "hours", empty: "No warning went from raised to in hand within this period." }),
      V("assets", "Predictive work by asset", "bar", `${inPeriod("HotelDetections", 'State in ("resolved", "scheduled")')}
| summarize Jobs = count() by AssetId
| order by Jobs desc`, { x: "AssetId", y: ["Jobs"], format: "int", labels: { AssetId: "Asset" } }),
      V("fleet", "Plant assets to watch now", "table", `HotelFleet()
| summarize arg_max(Timestamp, *) by AssetId
| where State != "ok"
| project Asset, Class, Zone, Health = round(Health, 0), RulDays = round(RulDays, 1), FailureProb = round(FailureProb * 100, 0), State
| order by Health asc
| take 12`, { formats: { Health: "int", RulDays: "days", FailureProb: "pct" }, labels: { RulDays: "Days to threshold", FailureProb: "Failure risk" }, empty: "Asset health streams in every 5 minutes while the app runs." }),
      V("latest", "Latest detections", "table", `${inPeriod("HotelDetections")}
| top 14 by Timestamp desc
| project Timestamp, Title, Category, Severity, State, Agent = _agent(Agent), MissionId`, { span: 2 }),
    ],
  },
  {
    id: "energy",
    group: "operations",
    title: "Energy and sustainability",
    audience: "Engineering and sustainability",
    summary: "Energy use against occupancy and the weather: solar's share, grid cost, CO₂, energy per occupied room and the hotel's daily load profile.",
    icon: "zap",
    kpis: {
      kql: `let p = ${withPrev("HotelPlant")};
${KPIS_PREV}
| summarize Energy = sumif(EnergyKwh, Cur) / 1000.0, Energy_prev = sumif(EnergyKwh, not(Cur)) / 1000.0,
    Solar = 100.0 * sumif(SolarKwh, Cur) / sumif(EnergyKwh, Cur), Solar_prev = 100.0 * sumif(SolarKwh, not(Cur)) / sumif(EnergyKwh, not(Cur)),
    GridCost = sumif(GridCostQar, Cur), GridCost_prev = sumif(GridCostQar, not(Cur)),
    Co2 = sumif(Co2Kg, Cur) / 1000.0, Co2_prev = sumif(Co2Kg, not(Cur)) / 1000.0,
    PerRoom = sumif(EnergyKwh, Cur) / sumif(RoomsSold, Cur), PerRoom_prev = sumif(EnergyKwh, not(Cur)) / sumif(RoomsSold, not(Cur))
| extend PeakKw = toscalar(p | where Cur | summarize max(LoadKw)), PeakKw_prev = toscalar(p | where not(Cur) | summarize max(LoadKw))`,
      tiles: [tile("Energy", "Energy used (MWh)", "num1", { better: "down" }), tile("Solar", "From solar", "pct"), tile("GridCost", "Grid cost", "qar", { better: "down" }), tile("Co2", "CO₂ (tonnes)", "num1", { better: "down" }), tile("PerRoom", "kWh per occupied room", "num1", { better: "down" }), tile("PeakKw", "Peak load (kW)", "int", { better: "down" })],
    },
    visuals: [
      V("daily", "Energy by day: grid and solar (MWh)", "stacked", `${KPIS}
| summarize Grid = round((sum(EnergyKwh) - sum(SolarKwh)) / 1000.0, 1), Solar = round(sum(SolarKwh) / 1000.0, 1) by Day = bin(Date, _grain)
| order by Day asc`, { x: "Day", y: ["Grid", "Solar"], format: "num1", span: 2 }),
      V("per-room", "kWh per occupied room", "line", `${KPIS}
| summarize PerRoom = round(sum(EnergyKwh) / sum(RoomsSold), 1) by Day = bin(Date, _grain)
| order by Day asc`, { x: "Day", y: ["PerRoom"], format: "num1", labels: { PerRoom: "kWh per occupied room" } }),
      V("profile", "Average day: load, chillers and solar (kW)", "area", `${inPeriod("HotelPlant")}
| summarize Load = round(avg(LoadKw), 0), Chillers = round(avg(ChillerKw), 0), Solar = round(avg(SolarKw), 0) by Hour = ${HOUR}
| order by Hour asc`, { x: "Hour", y: ["Load", "Chillers", "Solar"], format: "int" }),
      V("weather", "Heat drives cooling", "combo", `${inPeriod("HotelPlant")}
| summarize Cooling = round(avg(CoolingLoadPct), 1), Outdoor = round(avg(OutdoorC), 1) by Day = ${DAY}
| order by Day asc`, { x: "Day", bars: ["Cooling"], lines: ["Outdoor"], formats: { Cooling: "pct", Outdoor: "celsius" }, labels: { Cooling: "Cooling load", Outdoor: "Outdoor temperature" } }),
      V("cost", "Grid cost and CO₂", "combo", `${KPIS}
| summarize Cost = sum(GridCostQar), Co2 = round(sum(Co2Kg) / 1000.0, 2) by Day = bin(Date, _grain)
| order by Day asc`, { x: "Day", bars: ["Cost"], lines: ["Co2"], formats: { Cost: "qar", Co2: "num1" }, labels: { Cost: "Grid cost", Co2: "CO₂ (tonnes)" } }),
    ],
  },

  // ---------------- AI workforce & automation ----------------
  {
    id: "agent-workload",
    group: "ai",
    title: "AI agents: workload and value",
    audience: "COO, CIO",
    summary: "What each AI agent did: missions it led, steps it carried out, conversations and call minutes, the staff hours it returned by department and the value it created.",
    icon: "bot",
    agents: true,
    kpis: {
      kql: `let m = ${withPrev("HotelMissions")};
let c = ${withPrev("HotelConversations")};
let v = c | where not(Channel in ${CHAT});
let msg = ${withPrev("HotelMessages", 'Direction == "outbound"')};
let w = ${withPrev("HotelWorkforce")};
print
  ${pair("Missions", "m", "count()", 'Status == "completed"')},
  ${pair("Conversations", "c", "count()")},
  ${pair("CallMinutes", "v", "sum(DurationSec) / 60.0")},
  ${pair("Messages", "msg", "count()")},
  ${pair("Hours", "w", "sum(AiHoursReturned)")}`,
      tiles: [tile("Missions", "Missions completed", "int"), tile("Conversations", "Conversations", "int"), tile("CallMinutes", "Call minutes", "int"), tile("Messages", "Messages sent", "int"), tile("Hours", "Staff hours returned", "int", { hint: "The value rules' minutes" }), valueTile("created", "Value created", (v) => v.created, { gold: true })],
    },
    visuals: [
      V("leads", "Missions led by each agent", "bar", `${inPeriod("HotelMissions", 'Status == "completed"')}
| summarize Missions = count() by Agent = _agent(Lead)
| order by Missions desc`, { x: "Agent", y: ["Missions"], format: "int" }),
      V("steps", "Steps carried out, by agent", "stacked", `${inPeriod("HotelMissionEvents", `StepStatus == "done" and Step != "" and Actor in (${agentKeys()})`)}
| summarize Steps = count() by Day = ${DAY}, Agent = _agent(Actor)
| order by Day asc`, { x: "Day", long: { series: "Agent", value: "Steps" }, format: "int", span: 2 }),
      V("talks", "Conversations by agent", "bar", `${inPeriod("HotelConversations")}
| summarize Conversations = count() by Agent = _agent(AgentKey)
| order by Conversations desc`, { x: "Agent", y: ["Conversations"], format: "int" }),
      V("hours", "Staff hours returned by department", "bar", `${inPeriod("HotelWorkforce")}
| summarize Hours = round(sum(AiHoursReturned), 1) by Department
| where Hours > 0
| order by Hours desc`, { x: "Department", y: ["Hours"], format: "num1" }),
      V("table", "The agents", "table", `union
  (${inPeriod("HotelMissions")} | summarize Led = countif(Status == "completed") by Key = Lead),
  (${inPeriod("HotelMissionEvents", 'StepStatus == "done" and Step != ""')} | summarize Steps = count() by Key = Actor),
  (${inPeriod("HotelConversations")} | summarize Talks = count(), Minutes = round(sumif(DurationSec, not(Channel in ${CHAT})) / 60.0, 0) by Key = AgentKey)
| summarize Led = sum(Led), Steps = sum(Steps), Talks = sum(Talks), Minutes = sum(Minutes) by Key
| where Key in (${agentKeys()})
| project Agent = _agent(Key), Led, Steps, Talks, Minutes
| order by Led desc`, { formats: { Led: "int", Steps: "int", Talks: "int", Minutes: "int" }, labels: { Led: "Missions led", Steps: "Steps done", Talks: "Conversations", Minutes: "Call minutes" } }),
      VALUE_BY_CATEGORY,
    ],
  },
  {
    id: "automation",
    group: "ai",
    title: "Automation and autonomy",
    audience: "COO, risk and compliance",
    summary: "How much of the hotel's work starts and finishes without a person: the signals the agents acted on, under which policy, which needed a manager, and what starts each mission.",
    icon: "cpu",
    agents: true,
    kpis: {
      kql: `let d = ${withPrev("HotelDecisions")};
let m = ${withPrev("HotelMissions")};
print
  ${pair("Decisions", "d", "count()")},
  ${pair("Auto", "d", share('Mode == "auto"'))},
  ${pair("Approvals", "d", "count()", 'Mode == "approval"')},
  ${pair("Notify", "d", "count()", 'Mode == "notify"')},
  ${pair("FromSignals", "m", share('Trigger in ("iot", "watch", "signal", "autonomy")'))},
  ${pair("NoPerson", "m", share('Trigger != "operator"'))}`,
      tiles: [tile("Decisions", "Signals decided", "int"), tile("Auto", "Acted on their own", "pct"), tile("Approvals", "Needed a manager", "int", { better: "neutral" }), tile("Notify", "Noted for the team", "int", { better: "neutral" }), tile("FromSignals", "Missions started by signals", "pct"), tile("NoPerson", "Missions started without a person", "pct")],
    },
    visuals: [
      V("modes", "Decisions by policy outcome", "stacked", `${inPeriod("HotelDecisions")}
| summarize Decisions = count() by Day = ${DAY}, Mode
| order by Day asc`, { x: "Day", long: { series: "Mode", value: "Decisions" }, format: "int", map: { Mode: MODE }, span: 2 }),
      V("triggers", "What starts the missions", "donut", `${inPeriod("HotelMissions")}
| summarize Missions = count() by Trigger
| order by Missions desc`, { x: "Trigger", y: ["Missions"], format: "int", map: { Trigger: TRIGGER } }),
      V("categories", "Decisions by category", "bar", `${inPeriod("HotelDecisions")}
| summarize Decisions = count() by Category
| order by Decisions desc`, { x: "Category", y: ["Decisions"], format: "int" }),
      V("trend", "Missions started without a person", "line", `${inPeriod("HotelMissions")}
| summarize NoPerson = round(100.0 * countif(Trigger != "operator") / count(), 1) by Day = ${DAY}
| order by Day asc`, { x: "Day", y: ["NoPerson"], format: "pct", labels: { NoPerson: "Started without a person" } }),
      V("latest", "Latest decisions", "table", `${inPeriod("HotelDecisions")}
| top 14 by Timestamp desc
| project Timestamp, Title, Mode, Agent = _agent(Agent), Reason`, { map: { Mode: MODE }, span: 2 }),
    ],
  },

  // ---------------- Technology ----------------
  {
    id: "integrations",
    group: "technology",
    title: "Integrations health",
    audience: "IT and the CIO",
    summary: "Every call the agents make to Dynamics 365, Microsoft 365, Azure Communication Services, Azure SQL and Fabric: volume, success, latency and the errors behind any failure.",
    icon: "plug",
    kpis: {
      kql: `let i = ${withPrev("HotelIntegration")};
print
  ${pair("Calls", "i", "count()")},
  ${pair("Success", "i", share("Ok"))},
  ${pair("P95", "i", "percentile(DurationMs, 95)")},
  ${pair("Errors", "i", "count()", "not(Ok)")},
  ${pair("Throttled", "i", "count()", "Status == 429")},
  Services = toscalar(i | where Cur | summarize dcount(Service))`,
      tiles: [tile("Calls", "Calls", "int", { better: "neutral" }), tile("Success", "Succeeded", "pct2"), tile("P95", "95th percentile latency", "ms", { better: "down" }), tile("Errors", "Errors", "int", { better: "down" }), tile("Throttled", "Throttled (429)", "int", { better: "down" }), { key: "Services", label: "Systems connected", format: "int" }],
    },
    visuals: [
      V("services", "Calls by system", "bar", `${inPeriod("HotelIntegration")}
| summarize Calls = count() by Service
| order by Calls desc`, { x: "Service", y: ["Calls"], format: "int", map: { Service: SERVICE } }),
      V("latency", "Latency by system (ms)", "bar", `${inPeriod("HotelIntegration", "Ok")}
| summarize P50 = round(percentile(DurationMs, 50), 0), P95 = round(percentile(DurationMs, 95), 0) by Service
| order by P95 desc`, { x: "Service", y: ["P50", "P95"], format: "ms", map: { Service: SERVICE }, labels: { P50: "Median", P95: "95th percentile" } }),
      V("success", "Success rate by day", "line", `${inPeriod("HotelIntegration")}
| summarize Success = round(100.0 * countif(Ok) / count(), 2) by Day = ${DAY}
| order by Day asc`, { x: "Day", y: ["Success"], format: "pct2", labels: { Success: "Succeeded" } }),
      V("hours", "Calls by hour and system", "heatmap", `${inPeriod("HotelIntegration")}
| summarize Calls = count() by Service, Hour = ${HOUR}`, { x: "Hour", yAxis: "Service", value: "Calls", format: "int", map: { Service: SERVICE }, span: 2 }),
      V("errors", "Errors", "table", `${inPeriod("HotelIntegration", "not(Ok)")}
| summarize Errors = count(), Last = max(Timestamp) by Service, Status, Error
| order by Errors desc
| take 12`, { formats: { Errors: "int" }, map: { Service: SERVICE } }),
    ],
  },
  {
    id: "ai-usage",
    group: "technology",
    title: "AI models: usage, tokens and cost",
    audience: "CIO, AI platform team",
    summary: "The AI models at work: requests, tokens and voice minutes per service, latency and errors, and their cost by the value rules.",
    icon: "brain",
    kpis: {
      kql: `let u = ${withPrev("HotelAiUsage")};
let c = ${withPrev("HotelConversations")};
print
  ${pair("Requests", "u", "sum(Requests)")},
  ${pair("Tokens", "u", "(sum(TokensIn) + sum(TokensOut)) / 1e6")},
  ${pair("Voice", "u", "sum(AudioMinutes)")},
  ${pair("Cost", "u", "sum(CostQar)")},
  PerTask = toscalar(u | where Cur | summarize sum(CostQar)) / toscalar(c | where Cur | count), PerTask_prev = toscalar(u | where not(Cur) | summarize sum(CostQar)) / toscalar(c | where not(Cur) | count),
  ${pair("ErrorRate", "u", "100.0 * sum(Errors) / sum(Requests)")}`,
      tiles: [tile("Requests", "AI requests", "int", { better: "neutral" }), tile("Tokens", "Tokens (millions)", "num1", { better: "neutral" }), tile("Voice", "Voice minutes", "int", { better: "neutral" }), tile("Cost", "AI cost (value rules)", "qar", { better: "down" }), tile("PerTask", "Cost per conversation", "qar2", { better: "down" }), tile("ErrorRate", "Error rate", "pct2", { better: "down" })],
    },
    visuals: [
      V("tokens", "Tokens by day (millions)", "stacked", `${inPeriod("HotelAiUsage", "TokensIn + TokensOut > 0")}
| summarize Tokens = round((sum(TokensIn) + sum(TokensOut)) / 1e6, 2) by Day = ${DAY}, Service
| order by Day asc`, { x: "Day", long: { series: "Service", value: "Tokens" }, format: "num1", span: 2 }),
      V("cost", "AI cost by day", "stacked", `${inPeriod("HotelAiUsage", "CostQar > 0")}
| summarize Cost = round(sum(CostQar), 0) by Day = ${DAY}, Service
| order by Day asc`, { x: "Day", long: { series: "Service", value: "Cost" }, format: "qar" }),
      V("requests", "Requests by service", "donut", `${inPeriod("HotelAiUsage")}
| summarize Requests = sum(Requests) by Service
| order by Requests desc`, { x: "Service", y: ["Requests"], format: "int" }),
      V("latency", "Latency and errors by service", "table", `${inPeriod("HotelAiUsage")}
| summarize Requests = sum(Requests), P50 = round(avg(LatencyP50Ms), 0), P95 = round(avg(LatencyP95Ms), 0), Errors = sum(Errors), Throttled = sum(Throttled) by Service, Model
| order by Requests desc`, { formats: { Requests: "int", P50: "ms", P95: "ms", Errors: "int", Throttled: "int" }, labels: { P50: "Median latency", P95: "95th percentile" }, span: 2 }),
      V("hours", "Requests by hour of the day", "area", `${inPeriod("HotelAiUsage")}
| summarize Requests = sum(Requests) by Hour = ${HOUR}
| order by Hour asc`, { x: "Hour", y: ["Requests"], format: "int" }),
    ],
  },
  {
    id: "iot-fleet",
    group: "technology",
    title: "IoT estate and plant health",
    audience: "Engineering and IT",
    summary: "The sensors streaming from the building: readings by system, how many are outside normal, the chiller and diesel stories the AI caught, and the assets reporting.",
    icon: "radar",
    kpis: {
      kql: `let t = ${withPrev("HotelTelemetry")};
let p = ${withPrev("HotelPlant")};
print
  ${pair("Readings", "t", "count()")},
  Assets = toscalar(t | where Cur | summarize dcount(AssetId)),
  ${pair("Outside", "t", share('State != "ok"'))},
  OpenNow = toscalar(HotelDetections() | summarize arg_max(Timestamp, *) by DetectionId | where State in ("open", "in_progress") | count),
  ${pair("Autonomy", "p", "avg(AutonomyH)")},
  ${pair("Wifi", "p", "max(WifiClients)")}`,
      tiles: [tile("Readings", "Sensor readings", "int", { better: "neutral" }), { key: "Assets", label: "Assets reporting", format: "int" }, tile("Outside", "Readings outside normal", "pct2", { better: "down" }), { key: "OpenNow", label: "Open warnings now", format: "int", better: "down" }, tile("Autonomy", "Diesel autonomy (hours)", "num1"), tile("Wifi", "Peak Wi-Fi clients", "int", { better: "neutral" })],
    },
    visuals: [
      V("systems", "Readings by system", "bar", `${inPeriod("HotelTelemetry")}
| summarize Readings = count() by SystemName
| order by Readings desc`, { x: "SystemName", y: ["Readings"], format: "int", labels: { SystemName: "System" } }),
      V("states", "Readings outside normal", "stacked", `${inPeriod("HotelTelemetry", 'State != "ok"')}
| summarize Readings = count() by Day = ${DAY}, State
| order by Day asc`, { x: "Day", long: { series: "State", value: "Readings" }, format: "int" }),
      V("chillers", "Chiller vibration: the bearing the AI caught (mm/s)", "line", `${inPeriod("HotelTelemetry", 'Metric == "vibration" and AssetId startswith "chiller"')}
| summarize Vibration = round(avg(Value), 2) by Day = ${DAY}, Asset
| order by Day asc`, { x: "Day", long: { series: "Asset", value: "Vibration" }, format: "num2", span: 2 }),
      V("diesel", "Diesel in the tank (litres)", "area", `${inPeriod("HotelPlant")}
| summarize Litres = round(avg(DieselLitres), 0) by Day = ${DAY}
| order by Day asc`, { x: "Day", y: ["Litres"], format: "int" }),
      V("assets", "Assets", "table", `${inPeriod("HotelTelemetry")}
| summarize Readings = count(), Outside = round(100.0 * countif(State != "ok") / count(), 2), Metrics = dcount(Metric) by Asset, SystemName, Zone
| order by Outside desc
| take 14`, { formats: { Readings: "int", Outside: "pct2", Metrics: "int" }, labels: { Outside: "Outside normal", SystemName: "System" } }),
    ],
  },

  // ---------------- People ----------------
  {
    id: "workforce",
    group: "people",
    title: "People: cover, overtime and hours returned",
    audience: "HR director",
    summary: "Shifts by department: absences and how they were covered (a standby colleague the HR agent found, overtime or an agency), overtime hours and the staff time the AI returned.",
    icon: "users",
    kpis: {
      kql: `let w = ${withPrev("HotelWorkforce")};
let m = ${withPrev("HotelMissions")};
print
  ${pair("Shifts", "w", "sum(Planned)")},
  ${pair("Absences", "w", "sum(Absent)")},
  ${pair("Standby", "m", "count()", 'Type == "staff_cover" and Status == "completed"')},
  ${pair("Agency", "w", "sum(CoveredAgency)")},
  ${pair("Overtime", "w", "sum(OvertimeHours)")},
  ${pair("Hours", "w", "sum(AiHoursReturned)")}`,
      tiles: [tile("Shifts", "Staff shifts planned", "int", { better: "neutral" }), tile("Absences", "Absences", "int", { better: "down" }), tile("Standby", "Covered by the HR agent", "int"), tile("Agency", "Agency workers used", "int", { better: "down" }), tile("Overtime", "Overtime hours", "int", { better: "down" }), tile("Hours", "Staff hours returned by AI", "int", { hint: "The value rules' minutes" }), valueTile("agency", "Agency premium avoided (value rules)", (v) => v.categories.find((c) => c.key === "avoided")?.lines.find((l) => l.key === "staff_cover")?.total ?? 0)],
    },
    visuals: [
      V("cover", "How absences were covered", "stacked", `${inPeriod("HotelWorkforce")}
| summarize Standby = sum(CoveredStandby), Overtime = sum(CoveredOvertime), Agency = sum(CoveredAgency), Uncovered = sum(Uncovered) by Day = ${DAY}
| order by Day asc`, { x: "Day", y: ["Standby", "Overtime", "Agency", "Uncovered"], format: "int", labels: { Standby: "Standby colleague", Agency: "Agency worker", Uncovered: "Not covered" }, span: 2 }),
      V("absences", "Absences by department", "bar", `${inPeriod("HotelWorkforce")}
| summarize Absences = sum(Absent) by Department
| order by Absences desc`, { x: "Department", y: ["Absences"], format: "int" }),
      V("overtime", "Overtime hours by department", "bar", `${inPeriod("HotelWorkforce")}
| summarize Hours = round(sum(OvertimeHours), 0) by Department
| order by Hours desc`, { x: "Department", y: ["Hours"], format: "int" }),
      V("returned", "Staff hours the AI returned, by department", "bar", `${inPeriod("HotelWorkforce")}
| summarize Hours = round(sum(AiHoursReturned), 1) by Department
| where Hours > 0
| order by Hours desc`, { x: "Department", y: ["Hours"], format: "num1" }),
      V("table", "Departments", "table", `${inPeriod("HotelWorkforce")}
| summarize Planned = sum(Planned), Present = round(100.0 * sum(Present) / sum(Planned), 1), Absent = sum(Absent), Covered = round(100.0 * (sum(CoveredStandby) + sum(CoveredOvertime) + sum(CoveredAgency)) / sum(Absent), 1), Overtime = round(sum(OvertimeHours), 0), AiHours = round(sum(AiHoursReturned), 1) by Department
| order by Planned desc`, { formats: { Planned: "int", Present: "pct", Absent: "int", Covered: "pct", Overtime: "int", AiHours: "num1" }, labels: { Planned: "Staff shifts", Present: "Present", Covered: "Absences covered", Overtime: "Overtime hours", AiHours: "AI hours returned" }, span: 2 }),
    ],
  },
];

const BY_ID = new Map(REPORTS.map((r) => [r.id, r]));
const TELECOM_BY_ID = new Map(TELECOM_REPORTS.map((r) => [r.id, r]));
/** The catalogue for the database the app reads: QNBN's (NetworkOps) has its own reports. */
const telecomReports = () => Boolean(config.fabric.databases?.telecom) && fabric.database === config.fabric.databases.telecom;
/** Whether the app reads QNBN's NetworkOps database now (the KQL writers use its functions). */
export const telecomDatabase = telecomReports;
const activeSet = () => (telecomReports() ? { groups: TELECOM_GROUPS, reports: TELECOM_REPORTS, byId: TELECOM_BY_ID } : { groups: GROUPS, reports: REPORTS, byId: BY_ID });

/** The catalogue for the gallery (no queries). */
export function catalogue() {
  const { groups, reports } = activeSet();
  return {
    enabled: fabric.enabled,
    database: fabric.database || null,
    periods: PERIODS,
    groups: groups.map((g) => ({ ...g, reports: reports.filter((r) => r.group === g.id).map((r) => r.id) })),
    reports: reports.map(({ id, group, title, audience, summary, icon, kpis, visuals }) => ({ id, group, title, audience, summary, icon, tiles: kpis.tiles.map((t) => t.label), visuals: visuals.map((v) => ({ id: v.id, title: v.title, type: v.type })) })),
  };
}

// ---- running queries: a few at a time, one retry on throttling, results capped ----
let running = 0;
const waiting = [];
async function slot(fn) {
  while (running >= MAX_PARALLEL) await new Promise((resolve) => waiting.push(resolve));
  running += 1;
  try {
    return await fn();
  } finally {
    running -= 1;
    waiting.shift()?.();
  }
}

/** Runs one report query; JSON NaN and infinities become null. */
export async function runKql(kql, { timeoutSec = 25 } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      const result = await slot(() => fabric.table(kql, { timeoutMs: (timeoutSec + 5) * 1000, properties: limits({ timeoutSec, maxRecords: MAX_ROWS + 1 }) }));
      return { columns: result.columns, rows: result.rows.slice(0, MAX_ROWS).map(clean) };
    } catch (error) {
      if (attempt >= 1 || !/HTTP (429|5\d\d)|timeout|aborted/i.test(error.message)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
  }
}

function clean(row) {
  const out = {};
  for (const [k, v] of Object.entries(row)) out[k] = typeof v === "string" && /^(NaN|-?Infinity)$/.test(v) ? null : typeof v === "number" && !Number.isFinite(v) ? null : v;
  return out;
}

const kqlError = (error) => kqlErrorText(error).slice(0, 300);

/** Codes in a column shown as words (countries, channels, services…). */
function relabel(rows, map) {
  if (!map) return rows;
  return rows.map((row) => {
    const out = { ...row };
    for (const [column, words] of Object.entries(map)) if (out[column] != null && words[out[column]] != null) out[column] = words[out[column]];
    return out;
  });
}

/** The header lets a report's queries run with: the period, and the agents' names where the report shows them. */
export function headerFor(days, { agents = false } = {}) {
  return agents ? `${periodHeader(days)}\n${agentFn()}` : periodHeader(days);
}

const addDays = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** A period's dates in words (the last N complete hotel days). */
export function periodOf(days) {
  const today = hotelToday();
  return { days, from: addDays(today, -days), to: addDays(today, -1), today };
}

/** Value-ledger figures for the period, or the reason they could not be read. */
async function valueFor(days) {
  try {
    return { value: await valueLedger.period(days) };
  } catch (error) {
    return { error: String(error.message).slice(0, 200) };
  }
}

function scorecardTiles(visual) {
  const rows = visual?.rows ?? [];
  const good = (r) => (r.Better === "down" ? r.Actual <= r.Target : r.Actual >= r.Target);
  const better = (r) => r.Previous != null && (r.Better === "down" ? r.Actual < r.Previous : r.Actual > r.Previous);
  const measured = rows.filter((r) => r.Actual != null);
  return { onTarget: measured.filter(good).length, improving: measured.filter(better).length, watch: measured.filter((r) => !good(r)).length, measured: measured.length };
}

/** One visual: KQL rows (with the header) or value-ledger rows; never throws. */
async function runVisual(v, header, value) {
  const base = { id: v.id, title: v.title, type: v.type, x: v.x ?? null, y: v.y ?? null, long: v.long ?? null, bars: v.bars ?? null, lines: v.lines ?? null, yAxis: v.yAxis ?? null, value: v.value ?? null, format: v.format ?? null, formats: v.formats ?? null, labels: v.labels ?? null, order: v.order ?? null, horizontal: Boolean(v.horizontal), lowIsGood: Boolean(v.lowIsGood), span: v.span ?? 1, empty: v.empty ?? null };
  if (v.from === "value") {
    if (!value.value) return { ...base, source: "value", error: value.error ?? "The value ledger could not be read", columns: [], rows: [] };
    const { columns, rows } = v.build(value.value);
    return { ...base, source: "value", columns, rows, kql: null, rule: `The value rules (server/mission-value.js) on the record's counts: ${value.value.period.note ?? value.value.period.source}` };
  }
  const kql = `${header}\n${v.kql}`;
  const started = Date.now();
  try {
    const result = await runKql(kql);
    return { ...base, source: "kql", kql, ms: Date.now() - started, columns: result.columns, rows: relabel(result.rows, v.map) };
  } catch (error) {
    return { ...base, source: "kql", kql, ms: Date.now() - started, columns: [], rows: [], error: kqlError(error) };
  }
}

const cache = new Map();

/** A report run (or opened from the five minutes' copy) in the audit log: which report, which period, how it went. */
function auditReport(report, days, { cached = false, result = null, error = null } = {}) {
  const visuals = result?.visuals?.length ?? report.visuals.length;
  const failed = result ? [result.kpis?.error, ...result.visuals.map((v) => v.error)].filter(Boolean).length : 0;
  auditLog.record({
    category: "data",
    action: error ? `Could not run the report “${report.title}”` : cached ? `Opened the report “${report.title}”` : `Ran the report “${report.title}” on Microsoft Fabric`,
    outcome: error ? "failure" : "success",
    target: report.id,
    detail: [`the last ${days} days`, fabric.database || null, error ? kqlError(error) : `${visuals} visuals${failed ? `, ${failed} could not be read` : ""}`, result?.ms != null ? `${result.ms} ms` : null, cached ? "from the copy of the last five minutes" : null].filter(Boolean).join(" · "),
    source: "fabric-reports",
    data: { report: report.id, days, database: fabric.database || null, cached: cached || null, ms: result?.ms ?? null, failed: failed || null },
  });
}

/** One report for the last `days` complete hotel days (cached five minutes; `fresh` asks Fabric again). */
export function runReport(id, days, { fresh = false } = {}) {
  const report = activeSet().byId.get(id);
  if (!report) throw Object.assign(new Error("No such report"), { status: 404 });
  const n = PERIODS.includes(Number(days)) ? Number(days) : 30;
  if (!fabric.enabled) throw Object.assign(new Error("Microsoft Fabric is not connected to this app"), { status: 503 });
  const key = `${fabric.database}|${id}|${n}|${hotelToday()}`;
  const hit = cache.get(key);
  if (!fresh && hit && Date.now() - hit.at < CACHE_MS) {
    auditReport(report, n, { cached: true });
    return hit.promise;
  }
  const promise = build(report, n).then(
    (result) => {
      auditReport(report, n, { result });
      return result;
    },
    (error) => {
      cache.delete(key);
      auditReport(report, n, { error });
      throw error;
    },
  );
  cache.set(key, { at: Date.now(), promise });
  return promise;
}

/** Whether the period before this one is in the record (it holds 90 days: a 90-day period has nothing before it). */
export const hasPrevious = (days) => days * 2 <= 90;

async function build(report, days) {
  const started = Date.now();
  const header = headerFor(days, report);
  const compare = report.compare ?? "previous";
  const withPrevious = compare !== "previous" || hasPrevious(days);
  const needsValue = report.kpis.tiles.some((t) => t.from === "value") || report.visuals.some((v) => v.from === "value");
  const value = needsValue ? await valueFor(days) : {};
  const [kpiRow, visuals] = await Promise.all([
    report.kpis.kql
      ? runKql(`${header}\n${report.kpis.kql}`).then(
          (r) => ({ row: r.rows[0] ?? {} }),
          (error) => ({ error: kqlError(error), row: {} }),
        )
      : Promise.resolve({ row: {} }),
    Promise.all(report.visuals.map((v) => runVisual(v, header, value))),
  ]);
  const derived = report.derive === "scorecard" ? scorecardTiles(visuals.find((v) => v.type === "scorecard")) : {};
  const tiles = report.kpis.tiles.map((t) => {
    const raw = t.from === "value" ? (value.value ? t.pick(value.value) : null) : report.derive ? derived[t.key] : kpiRow.row[t.key];
    const prev = t.prev && t.from !== "value" && withPrevious ? (kpiRow.row[t.prev] ?? null) : null;
    const num = raw == null || raw === "" ? null : Number(raw);
    const before = prev == null || prev === "" ? null : Number(prev);
    const delta = num != null && before != null && Number.isFinite(before) && before !== 0 ? (num - before) / Math.abs(before) : null;
    return { key: t.key, label: t.label, format: t.format, value: Number.isFinite(num) ? num : null, prev: Number.isFinite(before) ? before : null, delta, better: t.better ?? "up", hint: t.hint ?? null, gold: Boolean(t.gold), source: t.from === "value" ? "value" : "kql", sub: t.sub ? { label: t.subLabel, value: Number(kpiRow.row[t.sub]) || null, format: t.subFormat ?? t.format } : null };
  });
  return {
    id: report.id,
    group: report.group,
    title: report.title,
    audience: report.audience,
    summary: report.summary,
    icon: report.icon,
    compare: withPrevious ? compare : "none",
    period: periodOf(days),
    at: new Date().toISOString(),
    ms: Date.now() - started,
    database: fabric.database,
    workspace: config.fabric.workspaceName || null,
    kpis: { tiles, kql: report.kpis.kql ? `${header}\n${report.kpis.kql}` : null, error: kpiRow.error ?? null },
    visuals,
    value: value.value ? { source: value.value.period.source, note: value.value.period.note, days: value.value.period.days } : value.error ? { error: value.error } : null,
  };
}
