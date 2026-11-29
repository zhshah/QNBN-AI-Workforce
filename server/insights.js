import { chatJson, chatText } from "./azure.js";
import { config } from "./config.js";
import { say, wordingNote } from "./vocabulary.js";
import { hotelToday } from "./crm.js";
import { fabric, kqlErrorText } from "./fabric.js";
import { enumText } from "./fabric-ai.js";
import { historyRows } from "./fabric-history.js";
import { TABLES, TIMELINE } from "./fabric-schema.js";
import { telecomDatabase } from "./fabric-reports.js";
import { NETWORK_TABLES, NETWORK_TIMELINE } from "./fabric-telecom.js";
import { capped, limits, readOnlyProblem } from "./kql-guard.js";
import { valueLedger } from "./value.js";
import { AGENTS } from "./personas.js";
import { SKILLS } from "./skills.js";
import { industry } from "./industry.js";
import { designer } from "./designer.js";
import { crmCustomer } from "./crm-view.js";
import { HOTEL_ROOMS } from "./seed-data.js";

/**
 * Microsoft Fabric and Dynamics 365, native in the console: 90-day analytics from the Eventhouse (KQL), questions in
 * plain words answered with KQL the AI writes (read-only, validated), the business case measured on the same record,
 * and Copilot insights on a customer's Dataverse records.
 */

const CACHE_MS = 5 * 60_000;
const cache = new Map();
function cached(key, load) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.promise;
  const promise = load().catch((error) => {
    cache.delete(key);
    throw error;
  });
  cache.set(key, { at: Date.now(), promise });
  return promise;
}

const FROM = "startofday(HotelDayStart() - 90d)";
const QUERIES = {
  days: `HotelKpis() | where Date >= ${FROM} | project Date = format_datetime(Date, "yyyy-MM-dd"), OccupancyPct, RevParQar, AdrQar, AiConversations, AiMissions, StaffHoursReturned, PositiveSentimentPct, SelfCheckIns, Arrivals, CallMinutes, Messages, Detections, WorkOrders | order by Date asc`,
  channels: `HotelConversations() | where Timestamp > HotelDayStart() - 30d | summarize Conversations = count(), Minutes = round(sum(DurationSec) / 60.0, 0), Contained = countif(Handoffs == 0) by Channel | order by Conversations desc`,
  missions: `HotelMissions() | where Timestamp > HotelDayStart() - 30d | summarize Missions = count(), Completed = countif(Status == "completed"), AvgMinutes = round(avg(DurationMin), 1) by Type | order by Missions desc | take 10`,
  sentiment: `HotelConversations() | where Timestamp > HotelDayStart() - 30d | summarize Conversations = count() by Sentiment | order by Conversations desc`,
  detections: `HotelDetections() | where Timestamp > HotelDayStart() - 30d | summarize Detections = dcount(DetectionId), Acted = dcountif(DetectionId, State in ("resolved", "scheduled")), ValueQar = round(sumif(ValueQar, State in ("resolved", "scheduled")), 0) by Category | order by ValueQar desc`,
};

const unavailable = () => Object.assign(new Error("Microsoft Fabric is not connected to this app"), { status: 503 });

/** The 90-day dashboards, each from one KQL query against the Eventhouse (cached for five minutes). */
export function analytics() {
  if (!fabric.enabled) throw unavailable();
  // The hotel's functions (HotelKpis(), HotelDetections() …) exist only in the hospitality edition's database.
  if (industry.active().id !== "hospitality") throw Object.assign(new Error("These analytics are the hospitality edition's: this edition's Fabric reports are under Fabric › Reports"), { status: 404 });
  return cached("analytics", async () => {
    const started = Date.now();
    const entries = await Promise.all(Object.entries(QUERIES).map(async ([key, csl]) => [key, await fabric.query(csl, { timeoutMs: 25_000 })]));
    return { ...Object.fromEntries(entries), database: fabric.database, queries: QUERIES, ms: Date.now() - started, at: new Date().toISOString() };
  });
}

// Columns added later (the CRM keys) are listed once the Eventhouse has them, so the AI never writes a query they break;
// tables added later (finance, feedback, housekeeping…) likewise, once fabric-setup has created them.
const schema = () =>
  Object.entries(TIMELINE)
    .filter(([, table]) => fabric.has(table))
    .map(([fn, table]) => `${fn}(): ${TABLES[table].doc}\n  columns: ${TABLES[table].columns.filter(([name, , added]) => !added || fabric.hasColumn(table, name)).map(([name, type]) => `${name}:${type}`).join(", ")}`)
    .join("\n");
const MAX_ROWS = 200;

// QNBN's NetworkOps database: its own functions, the values in its categorical columns and the measures it needs.
const networkSchema = () =>
  Object.entries(NETWORK_TIMELINE)
    .filter(([, table]) => fabric.has(table))
    .map(([fn, table]) => `${fn}(): ${NETWORK_TABLES[table].doc}\n  columns: ${NETWORK_TABLES[table].columns.map(([name, type]) => `${name}:${type}`).join(", ")}`)
    .join("\n");
const NETWORK_ENUMS = { NetTickets: ["Priority", "Status", "Cause", "DetectedBy", "SlaProfile", "Sector", "Product", "Region"], NetOrders: ["Stage", "Status", "Product", "Sector"], NetServices: ["Product", "Status", "Criticality", "SlaProfile", "Sector"], NetAlarms: ["Severity", "Type", "State"], NetJobs: ["Kind", "Type", "Contractor", "Status"], NetTelemetry: ["State", "Tier", "Region"], NetMissions: ["Type", "Status", "Lead", "Trigger"], NetComplaints: ["Event", "Status", "Category", "Channel", "Severity", "Escalation", "Sector"], NetInvoices: ["Event", "Status", "Period", "Sector"], NetDisputes: ["Status", "Reason", "Outcome"], NetAgreements: ["Type", "Status", "Family"], NetWorks: ["Status", "Type", "Outcome"], NetAccess: ["Status", "SiteName", "Purpose"], NetClaims: ["Status", "Contractor", "Outcome"], NetCapacityDaily: ["Tier", "Status", "Severity"], NetResilienceDaily: ["SharedKind", "Criticality", "Status"], NetClientHealthDaily: ["Tier", "Segment", "Sector", "TopDriver"], NetAssuranceFindings: ["Event", "Status", "Type", "Direction", "Outcome"], NetIntlDaily: ["System", "Kind", "Status"], NetRestoreTimeline: ["Stage", "OwnerKind", "Kind"], NetShiftHandovers: ["Event", "Slot", "Trigger"] };
let networkEnumCache = { at: 0, text: "" };
async function networkEnumText() {
  if (networkEnumCache.text && Date.now() - networkEnumCache.at < 30 * 60_000) return networkEnumCache.text;
  const parts = Object.entries(NETWORK_ENUMS)
    .filter(([fn]) => fabric.has(NETWORK_TIMELINE[fn]))
    .flatMap(([fn, columns]) => columns.map((c) => `(${fn}() | where Timestamp > NetDayStart() - 30d | summarize V = make_set(${c}, 25) | extend F = "${fn}", C = "${c}")`));
  if (!parts.length) return "";
  try {
    const rows = await fabric.query(`union ${parts.join(",\n")}`, { timeoutMs: 25_000 });
    networkEnumCache = { at: Date.now(), text: rows.filter((r) => (r.V ?? []).length).map((r) => `${r.F}().${r.C}: ${r.V.map((v) => JSON.stringify(v)).join(", ")}`).join("\n") };
  } catch (error) {
    console.warn("[analytics] could not read NetworkOps' column values:", kqlErrorText(error).slice(0, 160));
  }
  return networkEnumCache.text;
}
const NETWORK_EXAMPLES = [
  'NetTickets() | summarize arg_max(Timestamp, *) by TicketId | where OpenedAt >= NetDayStart() - 30d | summarize Tickets = count(), Breaches = countif(Breach), CreditsQar = round(sum(CreditQar), 0) by Priority | order by Priority asc',
  'NetTickets() | summarize arg_max(Timestamp, *) by TicketId | where Status == "resolved" and Outage and RestoredAt >= NetDayStart() - 90d | summarize Faults = count(), Under24hPct = round(100.0 * countif(FrtHours < 24) / count(), 1) by Month = startofmonth(RestoredAt + 3h)',
  'NetOrders() | summarize arg_max(Timestamp, *) by OrderId | where Status == "completed" and RfsAt >= NetDayStart() - 90d | summarize Orders = count(), OnTimePct = round(100.0 * countif(OnTime) / count(), 1), AvgSupplyDays = round(avg(SupplyDays), 1) by Product',
  'NetTelemetry() | where Timestamp >= NetDayStart() - 7d | summarize AvgDeltaDb = round(avg(DeltaDb), 2), MaxDeltaDb = round(max(DeltaDb), 2) by Segment | top 10 by MaxDeltaDb desc',
  'NetIncidents() | summarize arg_max(Timestamp, *) by IncidentId | project IncidentId, Title, Cause, OpenedAt, DurationH, ServicesDown, Clients, CreditsQar, RecoveryQar | order by OpenedAt desc',
  'NetRevenue() | where Month >= startofmonth(now()) - 365d | summarize MrcQar = sum(MrcQar), CreditsQar = sum(CreditsQar) by Month | order by Month asc',
  'NetComplaints() | where Event == "opened" and Timestamp >= NetDayStart() - 7d | summarize Complaints = count() by Category, Severity | order by Complaints desc',
  'NetComplaints() | summarize arg_max(Timestamp, *) by ComplaintId | where OpenedAt >= NetDayStart() - 7d | project ComplaintId, Client, Category, Severity, Status, Channel, OpenedAt, Subject | order by OpenedAt desc',
  'NetComplaints() | summarize arg_max(Timestamp, *) by ComplaintId | where OpenedAt >= NetDayStart() - 90d | summarize Complaints = count(), Open = countif(Status !in ("Resolved", "Closed")), ResolvedIn10DaysPct = round(100.0 * countif(isnotnull(ResolvedAt) and ResolvedAt <= ResolveDueAt) / countif(isnotnull(ResolvedAt)), 1), Escalated = countif(EscalationLevel > 0) by Month = startofmonth(OpenedAt + 3h)',
  'NetInvoices() | summarize arg_max(Timestamp, *) by InvoiceId | where BalanceQar > 0 and DueAt < now() | summarize OverdueQar = round(sum(BalanceQar), 0), Invoices = count(), OldestDays = max(DaysOverdue) by Client | top 10 by OverdueQar desc',
  'NetPayments() | where Timestamp >= ago(180d) | summarize CollectedQar = round(sum(AmountQar), 0), AvgDaysToPay = round(avg(DaysAfterIssue), 1), LatePct = round(100.0 * countif(DaysLate > 0) / count(), 1) by Month = startofmonth(Timestamp + 3h) | order by Month asc',
  'NetDisputes() | summarize arg_max(Timestamp, *) by DisputeId | summarize Disputes = count(), DisputedQar = round(sum(DisputedQar), 0), CreditedQar = round(sum(CreditQar), 0) by Status',
  'NetAgreements() | summarize arg_max(Timestamp, *) by AgreementId | where Type == "MSFA" and NoticeByAt < now() + 180d | project AgreementId, Client, Status, TermEndAt, NoticeByAt, MonthlyQar | order by NoticeByAt asc',
  'NetWorks() | summarize arg_max(Timestamp, *) by WorksId | where NotifiedAt >= NetDayStart() - 90d | summarize Works = count(), ShortNotice = countif(ShortNotice), Overran = countif(Outcome == "Overran") by Type',
];

/** What the AI writing KQL is told on QNBN's database. */
async function networkKqlPrompt() {
  const values = await networkEnumText();
  return `You write Kusto Query Language (KQL) for the Microsoft Fabric Eventhouse of ${config.hotel.name}: Qatar's national passive fibre network, run with AI agents. Use ONLY these functions; each returns the table's last 90 days plus today. Timestamps are UTC; Doha's day starts at NetDayStart() and local time is UTC+3. Today is ${hotelToday()}.
${networkSchema()}
${values ? `Values found in the categorical columns:\n${values}\n` : ""}Periods: today so far = Timestamp >= NetDayStart(); the last N complete days = Timestamp >= NetDayStart() - Nd and Timestamp < NetDayStart(); "this week" = Timestamp >= NetDayStart() - 6d; this month = Timestamp >= startofmonth(NetDayStart() + 3h) - 3h.
Facts: NetTickets(), NetOrders(), NetIncidents() and NetServices() have one row per change: take each record's latest state with summarize arg_max(Timestamp, *) by TicketId (OrderId, IncidentId, ServiceId) before counting. Faults = tickets with Outage == true; repair-time compliance (R6) = share of resolved outage tickets with FrtHours < 24 (and < 48); supply-time compliance (R5) = share of completed orders with OnTime. Service credits = CreditQar on tickets (CreditsQar on incidents). Revenue months are in NetRevenue() (column Month). Cables are Segment IDs (WB-MS-01); clients have ClientId and Client. QNBN's clients are organisations: complaints from their representatives are in NetComplaints() (one row per change: a complaint registered = Event == "opened"; its latest state = arg_max(Timestamp, *) by ComplaintId; open = Status not Resolved or Closed); invoices in NetInvoices() (latest state by InvoiceId; overdue = BalanceQar > 0 and DueAt in the past), payments in NetPayments(), billing disputes in NetDisputes(), framework agreements and renewals in NetAgreements(), planned works in NetWorks(), central office access in NetAccess(), service reviews in NetReviews() and damage claims in NetClaims(). Invoices, payments, disputes, agreements and reviews keep their real calendar dates (more than 90 days back). Doha calendar bins: Day = startofday(X + 3h) and Month = startofmonth(X + 3h), never subtract the 3 hours again (the label must stay on the Doha day or month).
Rules: exactly one read-only query; never control commands, set statements, plugins (evaluate), render or external data; always aggregate, top or take (at most 200 rows); give columns clear names; for daily trends bin(Timestamp + 3h, 1d); money is QAR; prefer one function over joins.
Queries that work on this Eventhouse:
${NETWORK_EXAMPLES.join("\n")}
Return JSON only: {"kql": "...", "title": "a short chart title", "chart": {"type": "line" | "bar" | "table" | "number", "x": "label or date column", "y": ["numeric column", ...]}}`;
}

/** What the AI that writes KQL is told: the functions and their columns, the values found in them and what works. */
async function kqlPrompt() {
  if (telecomDatabase()) return networkKqlPrompt();
  const values = await enumText();
  return `You write Kusto Query Language (KQL) for the Microsoft Fabric Eventhouse of ${config.hotel.name}, a 300-room hotel in Doha run with AI agents. Use ONLY these functions; each returns the table's last 90 days plus today. Timestamps are UTC; the hotel's day starts at HotelDayStart() and local time is UTC+3. Today is the hotel date ${hotelToday()}.
${schema()}
${values ? `Values found in the categorical columns:\n${values}\n` : ""}Periods: today so far = Timestamp >= HotelDayStart(); the last N complete days = Timestamp >= HotelDayStart() - Nd and Timestamp < HotelDayStart(); "this week" = the last 7 days including today = Timestamp >= HotelDayStart() - 6d. HotelKpis() has one row per hotel date (column Date, 00:00 UTC of that date): its last N complete days = Date >= startofday(now() + 3h) - Nd and Date < startofday(now() + 3h).
Rules: exactly one read-only query; never control commands, set statements, plugins (evaluate), render or external data; always aggregate, top or take (at most 200 rows); give columns clear names; for daily trends use HotelKpis() (one row per day, column Date) or bin(Timestamp + 3h, 1d); money is QAR; prefer one function over joins.
Queries that work on this Eventhouse:
${Object.values(QUERIES).join("\n")}
Return JSON only: {"kql": "...", "title": "a short chart title", "chart": {"type": "line" | "bar" | "table" | "number", "x": "label or date column", "y": ["numeric column", ...]}}`;
}

/**
 * A question in plain words as one KQL query the AI writes, run on the Eventhouse: read-only (server/kql-guard.js),
 * capped at 200 rows and a server timeout; a refused or failing query gets one repair. Columns come with their types.
 */
export async function fabricQuestion(question, { timeoutMs = 20_000 } = {}) {
  if (!fabric.enabled) throw unavailable();
  const started = Date.now();
  const messages = [
    { role: "system", content: await kqlPrompt() },
    { role: "user", content: question },
  ];
  // A reasoning model spends part of the budget thinking: too small a budget leaves no room for the JSON.
  let plan = await chatJson(messages, { maxTokens: 4000, timeoutMs: 45_000 });
  for (let attempt = 0; ; attempt++) {
    const kql = String(plan?.kql ?? plan?.query ?? plan?.KQL ?? "")
      .trim()
      .replace(/\|\s*render\b[\s\S]*$/i, "")
      .replace(/;\s*$/, "");
    const refused = readOnlyProblem(kql);
    let failure = refused;
    if (refused) console.warn("[analytics] refused the AI's query:", refused, kql.slice(0, 200));
    else {
      try {
        const result = await fabric.table(capped(kql, MAX_ROWS + 1), { timeoutMs, properties: limits({ timeoutSec: Math.max(5, Math.round(timeoutMs / 1000) - 2), maxRecords: MAX_ROWS + 1 }) });
        return { question, kql, plan, repaired: attempt > 0, columns: result.columns, rows: result.rows.slice(0, MAX_ROWS), truncated: result.rows.length > MAX_ROWS, ms: Date.now() - started };
      } catch (error) {
        failure = kqlErrorText(error);
      }
    }
    if (attempt >= 1) throw Object.assign(new Error(refused ? "The AI did not produce a read-only KQL query: ask in another way" : `Fabric could not run the AI's query: ${failure.slice(0, 160)}`), { status: 422, kql });
    messages.push({ role: "assistant", content: JSON.stringify(plan) }, { role: "user", content: `${refused ? "The query was refused" : "The Eventhouse returned this error"}: ${failure.slice(0, 400)}\nFix the query (one read-only query) and return the whole JSON again.` });
    plan = await chatJson(messages, { maxTokens: 4000, timeoutMs: 45_000 });
  }
}

/** A question in plain words, answered from the Eventhouse with KQL the AI writes (shown, read-only, one repair try). */
export async function ask(question) {
  const q = String(question ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
  if (q.length < 6) throw Object.assign(new Error(telecomDatabase() ? "Ask a question about the network's data" : "Ask a question about the hotel's data"), { status: 400 });
  const { kql, plan, rows } = await fabricQuestion(q);
  const answer = await chatText(
    [
      { role: "system", content: `${say("Answer the hotel manager's question in one or two short sentences from the query results. Be specific with the key numbers (money in QAR); for a series give the range, average or the highest and lowest, never every row. If the results are empty, say so.")}${wordingNote(config.hotel.vocab, config.hotel.name) ? `\n\n${wordingNote(config.hotel.vocab, config.hotel.name)}` : ""}` },
      { role: "user", content: `Question: ${q}\nResults (first rows): ${JSON.stringify(rows.slice(0, 30))}` },
    ],
    { maxTokens: 600 },
  ).catch(() => "");
  const columns = rows[0] ? Object.keys(rows[0]) : [];
  return { question: q, kql, title: String(plan?.title ?? q).slice(0, 100), chart: chartOf(plan, columns), columns, rows, answer: answer.trim() };
}

/** The chart the AI planned for its query, checked against the columns the query returned. */
export function chartOf(plan, columns) {
  const chart = plan?.chart && typeof plan.chart === "object" ? plan.chart : { type: "table" };
  return { type: ["line", "bar", "table", "number"].includes(chart.type) ? chart.type : "table", x: columns.includes(chart.x) ? chart.x : columns[0], y: (Array.isArray(chart.y) ? chart.y : [chart.y]).filter((c) => columns.includes(c)).slice(0, 3) };
}

/** The same 90 days from the generator that filled the Eventhouse (when Fabric can't be read). */
function modelRecord() {
  const day = hotelToday();
  const days = [];
  let conversations = 0;
  let contained = 0;
  let raised = 0;
  let acted = 0;
  const since30 = Date.parse(`${day}T00:00:00+03:00`) - 30 * 86_400_000;
  for (const [table, row] of historyRows({ anchorDay: day, days: 90, stepMin: 1440, raw: true })) {
    const at = new Date(row.Timestamp ?? row.Date).getTime();
    if (table === "DailyKpis") days.push(row);
    else if (table === "Conversations" && at > since30) {
      conversations += 1;
      if (!Number(row.Handoffs)) contained += 1;
    } else if (table === "Detections") {
      if (row.State === "open") raised += 1;
      else if (["resolved", "scheduled"].includes(row.State)) acted += 1;
    }
  }
  const avg = (key) => days.reduce((s, d) => s + (Number(d[key]) || 0), 0) / Math.max(1, days.length);
  const total = (key) => days.reduce((s, d) => s + (Number(d[key]) || 0), 0);
  return {
    k: { Days: days.length, Conversations: avg("AiConversations"), Missions: avg("AiMissions"), SelfCheckIns: total("SelfCheckIns"), Arrivals: total("Arrivals"), CallMinutes: avg("CallMinutes"), Messages: avg("Messages"), Detections: avg("Detections"), WorkOrders: avg("WorkOrders"), StaffHours: avg("StaffHoursReturned"), Positive: avg("PositiveSentimentPct"), Occupancy: avg("OccupancyPct") },
    c: { Total: conversations, Contained: contained },
    d: { Total: raised, Acted: acted },
  };
}

/** Challenge, success, frequency, impact and reuse: measured on the hotel's record (Fabric) and the value ledger. */
export function businessCase() {
  return cached("business", async () => {
    let record = null;
    let source = "model";
    if (fabric.enabled) {
      try {
        const [k, c, d] = await Promise.all([
          fabric.query(`HotelKpis() | where Date >= ${FROM} | summarize Days = count(), Conversations = avg(AiConversations), Missions = avg(AiMissions), SelfCheckIns = sum(SelfCheckIns), Arrivals = sum(Arrivals), CallMinutes = avg(CallMinutes), Messages = avg(Messages), Detections = avg(Detections), WorkOrders = avg(WorkOrders), StaffHours = avg(StaffHoursReturned), Positive = avg(PositiveSentimentPct), Occupancy = avg(OccupancyPct)`, { timeoutMs: 25_000 }),
          fabric.query("HotelConversations() | where Timestamp > HotelDayStart() - 30d | summarize Total = count(), Contained = countif(Handoffs == 0)", { timeoutMs: 25_000 }),
          fabric.query('HotelDetections() | where Timestamp >= HotelDayStart() - 90d and Timestamp < HotelDayStart() | summarize Total = countif(State == "open"), Acted = countif(State in ("resolved", "scheduled"))', { timeoutMs: 25_000 }),
        ]);
        if (k[0]?.Days > 0) {
          record = { k: k[0], c: c[0] ?? { Total: 0, Contained: 0 }, d: d[0] ?? { Total: 0, Acted: 0 } };
          source = "fabric";
        }
      } catch {
        // fall back to the model of the same record
      }
    }
    record ??= modelRecord();
    const { k, c, d } = record;
    // Every value figure comes from the value ledger, so this page shows the same numbers as every other screen.
    const ledger = await valueLedger.ledger();
    const v = ledger.last90;
    const days = ledger.period.days || 1;
    const totals = Object.fromEntries(v.categories.map((x) => [x.key, x.subtotal]));
    const pct = (value) => (value > 1 ? value / 100 : value);
    return {
      source,
      database: fabric.database || null,
      success: [
        { id: "contained", label: "Guest conversations the AI resolves without a hand-off", target: 0.8, actual: c.Total ? c.Contained / c.Total : null, format: "pct", basis: `${c.Total.toLocaleString("en-US")} conversations, last 30 days` },
        { id: "sentiment", label: "Positive guest sentiment", target: 0.75, actual: k.Positive != null ? pct(k.Positive) : null, format: "pct", basis: "daily average, 90 days" },
        { id: "staff", label: "Staff hours returned per day", target: 8, actual: v.counts.staffMinutes / 60 / days, format: "hours", basis: `value breakdown, ${days} days` },
        { id: "predicted", label: "Predicted failures fixed before they happen", target: 0.9, actual: d.Total ? Math.min(1, d.Acted / d.Total) : null, format: "pct", basis: `${d.Acted.toLocaleString("en-US")} of ${d.Total.toLocaleString("en-US")} sensor warnings acted on, 90 days` },
        { id: "selfcheckin", label: "Arrivals checked in at the passport kiosk", target: 0.3, actual: k.Arrivals ? k.SelfCheckIns / k.Arrivals : null, format: "pct", basis: `${Math.round(k.Arrivals ?? 0).toLocaleString("en-US")} arrivals, 90 days` },
        { id: "roi", label: "Value created per QAR of AI and Azure cost", target: 10, actual: v.cost ? v.created / v.cost : null, format: "x", basis: `value breakdown, ${days} days` },
      ],
      frequency: [
        { label: "AI conversations with guests, staff and partners", perDay: k.Conversations, unit: "a day" },
        { label: "Multi-agent missions", perDay: k.Missions, unit: "a day" },
        { label: "Call minutes handled by AI", perDay: k.CallMinutes, unit: "a day" },
        { label: "WhatsApp, SMS and email messages", perDay: k.Messages, unit: "a day" },
        { label: "Sensor warnings raised", perDay: k.Detections, unit: "a day" },
        { label: "Work orders raised", perDay: k.WorkOrders, unit: "a day" },
      ],
      guestConversationsPerDay: v.counts.guestTalks / days,
      occupancy: k.Occupancy,
      rooms: HOTEL_ROOMS,
      impact: { total90: v.total, perDay: v.perDay, perYear: v.perYear, totals, cost90: v.cost, created90: v.created, valueSource: ledger.period.source, days: ledger.period.days, pctOfRoomRevenue: v.sanity.pctOfRoomRevenue, range: { perYear: ledger.scenarios.allWarnings.perYear }, fullScale: ledger.fullScale },
      reuse: { industries: industry.packs().length, agents: Object.keys(AGENTS).length, skills: Object.keys(SKILLS).length, processes: designer.scenarios().length },
    };
  });
}

/** Copilot for the CRM: a customer's Dataverse records summarised, with risk and the next best actions. */
export async function customerInsight(ref) {
  const record = await crmCustomer(ref);
  if (!record.connected) throw Object.assign(new Error(record.reason ?? "Dynamics 365 is not connected"), { status: 503 });
  if (!record.found) throw Object.assign(new Error("This customer has no record in Dynamics 365 yet"), { status: 404 });
  const strip = (list) => list.map(({ url: _url, call: _call, ...x }) => x);
  const facts = { customer: { ...record.contact, url: undefined }, bookings: strip(record.bookings).slice(0, 6), cases: strip(record.cases), timeline: strip(record.timeline).slice(0, 10), opportunities: strip(record.opportunities) };
  const result = await chatJson(
    [
      {
        role: "system",
        content: `You are Copilot in the CRM of ${config.hotel.name} (Dynamics 365 Customer Service and Sales). From one customer's Dataverse records, brief the guest relations manager. Return JSON only: {"summary": "3-4 sentences: who they are, their value and loyalty, the current or next stay, how the AI agents served them", "risk": "low" | "medium" | "high", "riskReason": "one sentence", "nextBestActions": [{"action": "...", "why": "...", "owner": one of ${JSON.stringify(Object.keys(AGENTS))} or "person"}] (2 or 3)}. Use only these records; never invent bookings, prices or dates. Money is in QAR.`,
      },
      { role: "user", content: JSON.stringify(facts) },
    ],
    { maxTokens: 2500 },
  );
  const actions = (Array.isArray(result?.nextBestActions) ? result.nextBestActions : []).slice(0, 3).map((a) => ({ action: String(a?.action ?? "").slice(0, 200), why: String(a?.why ?? "").slice(0, 300), owner: AGENTS[a?.owner] ? `${AGENTS[a.owner].name} · ${AGENTS[a.owner].title}` : "A person in the hotel team" }));
  return {
    summary: String(result?.summary ?? "").slice(0, 1200),
    risk: ["low", "medium", "high"].includes(result?.risk) ? result.risk : "low",
    riskReason: String(result?.riskReason ?? "").slice(0, 300),
    nextBestActions: actions.filter((a) => a.action),
    grounding: { bookings: record.bookings.length, cases: record.cases.length, activities: record.timeline.length, opportunities: record.opportunities.length },
    at: new Date().toISOString(),
  };
}
