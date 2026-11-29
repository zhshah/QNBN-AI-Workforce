import { platformEvents } from "./platform-events.js";

/**
 * The platform's notable moments as typed events on the event bus (server/platform-events.js): each module keeps its own
 * emitter, and this wiring publishes from them. The types and their data fields are a contract: designed processes start
 * on them (Designer › "When something happens") and outside systems subscribe to them (Integration Hub › Outbound
 * webhooks), so each one is defined here once, with its fields and a realistic sample.
 *
 * Where a module only says that something changed, its state is compared with what was seen before, so an event fires
 * once (a mission's completion, a goal falling behind, a knowledge source finishing). An event that belongs to a mission
 * carries the mission's ID as its correlation ID; its subject says what it is about, its actor who did it (a person, an
 * AI agent or the platform), and its summary is one line a person reads. Data stays small: message text only as a
 * snippet, and never a secret.
 *
 * server/index.js calls wirePlatformEvents() once, after every module has loaded: it loads the kept events, subscribes to
 * the modules and publishes platform.started.
 */

const SNIPPET = 300;
const clip = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
/** Text a person wrote, at most `max` characters (an ellipsis says where it was cut). */
const snippet = (value, max = SNIPPET) => {
  const text = clip(value, 100_000);
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
};
const money = (amount) => (Number.isFinite(amount) ? ` (QAR ${Math.round(amount).toLocaleString("en-US")})` : "");
const duration = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}`;
const words = (value) => String(value ?? "").replace(/_/g, " ");
const minutesBetween = (from, to) => (from && to ? Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 60_000)) : null);
const numberOr = (value) => (Number.isFinite(Number(value)) && value !== null && value !== "" ? Number(value) : null);
const f = (key, label, type = "text") => ({ key, label, type });

// ---------- the catalog ----------

const MISSION_FIELDS = [
  f("missionId", "Mission ID"),
  f("process", "Process or playbook"),
  f("processId", "Process ID (SC-…) or playbook type"),
  f("agent", "Lead AI agent (its key)"),
  f("agentName", "Lead AI agent"),
  f("status", "Mission status"),
  f("trigger", "What started it"),
  f("about", "The customer or record it is about"),
  f("startedBy", "The person who started it"),
  f("summary", "Where it stands, in words"),
  f("practice", "A practice run (nothing reaches a real person)", "boolean"),
];
const mission = (status, summary, extra = {}) => ({ missionId: "WF-3F9A21", process: "Fibre cut: restore the trunk", processId: "SC-7C21D0", agent: "operations", agentName: "Yousef", status, trigger: "alarm", about: "Ooredoo Qatar", startedBy: null, summary, practice: false, ...extra });
const APPROVAL_FIELDS = [
  f("requestId", "Request ID"),
  f("agent", "AI agent (its key)"),
  f("agentName", "AI agent"),
  f("op", "Operation (its key)"),
  f("opLabel", "Operation"),
  f("what", "What the agent asks to do"),
  f("amount", "Amount (QAR)", "number"),
  f("missionId", "Mission ID"),
  f("kind", "Kind of request"),
  f("guardrail", "The guardrail that asked for a person"),
  f("practice", "A practice run", "boolean"),
];
const approval = { requestId: "AR-9C41D2", agent: "finance", agentName: "Amira", op: "po.approve", opLabel: "Approve purchase orders on its own", what: "approve the emergency splicing crew from Gulf FiberWorks", amount: 42000, missionId: "WF-3F9A21", kind: "gate", guardrail: null, practice: false };
const CALL_FIELDS = [
  f("callId", "Call ID"),
  f("direction", "Direction: inbound, outbound or walk-up (the avatar)"),
  f("party", "Who is on the other side"),
  f("agent", "AI agent (its key)"),
  f("agentName", "AI agent"),
  f("purpose", "What the call is for"),
  f("missionId", "Mission ID"),
  f("standIn", "An AI plays the other side (a rehearsal)", "boolean"),
  f("practice", "A practice run", "boolean"),
];
const call = { callId: "c2f7d41e-0b6a-4e8e-9a51-3d1f0c9b7a22", direction: "outbound", party: "Eng. Tariq Mansour (Gulf FiberWorks)", agent: "transport", agentName: "Karim", purpose: "Dispatch the splicing crew to MH-114", missionId: "WF-3F9A21", standIn: false, practice: false };
const CASE_FIELDS = [f("caseId", "Item ID (HL-…)"), f("kind", "Kind: email, approval or mission"), f("title", "What waits")];
const MONITORING_FIELDS = [
  f("incidentId", "Incident ID"),
  f("service", "Service"),
  f("group", "Group of services"),
  f("check", "Check (its key)"),
  f("severity", "Severity: critical or warning"),
  f("state", "State: down or degraded"),
  f("detail", "What the check found"),
  f("since", "Since", "date"),
];
const monitoring = { incidentId: "SI-4D20A7", service: "Dynamics 365", group: "business", check: "dynamics", severity: "critical", state: "down", detail: "Dynamics 365 does not answer (HTTP 503): 4 changes wait to sync", since: "2026-11-27T05:42:10.000Z" };
const ORDER_FIELDS = [f("orderId", "Order number"), f("clientName", "Client"), f("title", "Order")];
const AI_BUDGET_FIELDS = [
  f("threshold", "Threshold reached (% of the budget)", "number"),
  f("pct", "Spent so far (% of the budget)", "number"),
  f("spentUsd", "Spent this month (USD)", "number"),
  f("monthlyUsd", "Monthly AI budget (USD)", "number"),
  f("forecastUsd", "Heading for this month (USD)", "number"),
  f("month", "Month (YYYY-MM)"),
  f("atLimit", "When it is spent: alert, economy or pause"),
];
const AI_LIMIT_FIELDS = [f("workload", "Part of the app (its key)"), f("label", "Part of the app"), f("reason", "Why: off, paused, budget, daily-cap or daily-total"), f("message", "What people are told")];
const INCIDENT_FIELDS = [
  f("incidentId", "Network incident ID"),
  f("kind", "Kind: cut, degrade, dig, water or power"),
  f("label", "Kind, in words"),
  f("title", "What happened"),
  f("target", "Cable, closure or site"),
  f("km", "Distance along the cable (km)", "number"),
  f("circuitsDown", "Circuits down", "number"),
  f("circuitsRerouted", "Circuits on their diverse route", "number"),
  f("clients", "Clients hit", "list"),
  f("status", "Status"),
  f("runbook", "Runbook started"),
  f("missionId", "Mission ID"),
];
const incident = { incidentId: "NI-81C3F0", kind: "cut", label: "Fibre cut", title: "Fibre cut on TR-WB-03 at 2.41 km", target: "TR-WB-03", km: 2.41, circuitsDown: 3, circuitsRerouted: 9, clients: ["Ooredoo Qatar", "Hamad Medical Corporation"], status: "active", runbook: null, missionId: null };
const ACTION_FIELDS = [
  f("runId", "Run ID"),
  f("action", "Action (its ID)"),
  f("title", "Action"),
  f("module", "Module"),
  f("risk", "Risk: read, write, send or money"),
  f("via", "Run from: designer, agent, orchestrator, assistant, mcp, console or api"),
  f("agent", "AI agent (its key)"),
  f("agentName", "AI agent"),
  f("status", "Status"),
  f("summary", "What happened, in words"),
  f("missionId", "Mission ID"),
  f("jobId", "AI agent job it was a tool call of"),
  f("step", "Step of the mission"),
  f("practice", "A practice run", "boolean"),
  f("ms", "Time it took (ms)", "number"),
  f("by", "The person it ran for"),
];

export const EVENT_TYPES = [
  // Missions
  { type: "mission.started", module: "Missions", title: "A mission started", description: "An AI agent started a mission: a designed process, a playbook or a runbook. Every event of the mission carries its ID as the correlation ID.", fields: MISSION_FIELDS, sample: mission("working", "Starting") },
  { type: "mission.waiting", module: "Missions", title: "A mission needs a person", description: "A mission stopped to wait for a person: an approval, or a problem only a person can solve. It fires each time the mission starts waiting.", fields: [...MISSION_FIELDS, f("waitingFor", "Waiting for: approval or person")], sample: mission("awaiting_approval", "Waiting for the duty NOC manager: Amira asks to approve the emergency splicing crew (QAR 42,000)", { waitingFor: "approval" }) },
  { type: "mission.completed", module: "Missions", title: "A mission completed", description: "A mission finished its work. It fires once for each mission.", fields: MISSION_FIELDS, sample: mission("completed", "Spliced and verified with an OTDR test: every circuit back on its primary route") },
  { type: "mission.failed", module: "Missions", title: "A mission failed or was declined", description: "A mission ended without doing its work: it failed, or a person declined it. It fires once for each mission.", fields: MISSION_FIELDS, sample: mission("failed", "The crew could not be reached: retry to call again") },
  { type: "mission.cancelled", module: "Missions", title: "A mission was cancelled", description: "A person cancelled a mission before it finished. It fires once for each mission.", fields: MISSION_FIELDS, sample: mission("cancelled", "Cancelled by an operator") },
  // Approvals
  { type: "approval.requested", module: "Approvals", title: "An AI agent asks for approval", description: "An AI agent needs a person's go-ahead before it acts: its permissions, its limit or a guardrail say a person decides.", fields: APPROVAL_FIELDS, sample: approval },
  { type: "approval.decided", module: "Approvals", title: "An approval was decided", description: "A person approved or declined an AI agent's request (in the app, in Microsoft Teams or by email), or it stopped waiting.", fields: [...APPROVAL_FIELDS, f("decision", "Decision: approved, declined or expired"), f("by", "Decided by"), f("via", "Where: teams, app or email"), f("comment", "Their comment")], sample: { ...approval, decision: "approved", by: "Hamad Saleh", via: "teams", comment: "Go ahead: critical government circuits first" } },
  // Messages
  {
    type: "email.received",
    module: "Messages",
    title: "An email arrived",
    description: "An email reached the organisation's mailbox and the AI agents read it. It fires once, when they have read it (the intent and the mission it belongs to are known then).",
    fields: [f("emailId", "Email ID"), f("from", "From (address)"), f("fromName", "From"), f("to", "To (the mailbox)"), f("subject", "Subject"), f("snippet", "The start of the text"), f("messageId", "Internet message ID"), f("missionId", "Mission the thread belongs to"), f("intent", "What the agents read it as"), f("status", "What the agents did"), f("test", "A test email", "boolean")],
    sample: { emailId: "IN-4c2a91f0", from: "noc@ooredoo.qa", fromName: "Ooredoo NOC", to: "servicedesk@qnbn.qa", subject: "Re: Restoration update for QN-P2P-21044 · Ref WF-3F9A21", snippet: "Thanks, our core team confirms the link is back. Please send the RFO when it is ready.", messageId: "<CAF1x9@mail.ooredoo.qa>", missionId: "WF-3F9A21", intent: "confirmation", status: "mission_updated", test: false },
  },
  { type: "sms.received", module: "Messages", title: "An SMS arrived", description: "Someone texted the organisation's number.", fields: [f("messageId", "Message ID"), f("from", "From (number)"), f("name", "From"), f("snippet", "The text"), f("verified", "Recognised as"), f("via", "Through: acs or infobip"), f("keyword", "An opt-out or opt-in keyword (STOP, START)", "boolean"), f("test", "Sent from the console's test handset", "boolean")], sample: { messageId: "S-7f3a92c1", from: "+97455501234", name: "Eng. Tariq Mansour", snippet: "Crew on site at MH-114, starting the splice now.", verified: null, via: "acs", keyword: false, test: false } },
  { type: "whatsapp.received", module: "Messages", title: "A WhatsApp message arrived", description: "Someone wrote to the organisation's WhatsApp number.", fields: [f("messageId", "Message ID"), f("from", "From (number)"), f("name", "From"), f("snippet", "The text"), f("kind", "Kind: text, image, location…"), f("verified", "Recognised as"), f("line", "Line: acs or infobip")], sample: { messageId: "W-0b81e4d2", from: "+97455507788", name: "Noura Al-Kuwari", snippet: "Is the outage in West Bay fixed? Our site is still down.", kind: "text", verified: null, line: "acs" } },
  { type: "message.failed", module: "Messages", title: "A message was not delivered", description: "An email, SMS or WhatsApp message an AI agent sent was not delivered, with the reason.", fields: [f("channel", "Channel: email, sms or whatsapp"), f("messageId", "Message ID"), f("to", "To (address or number)"), f("toName", "To"), f("subject", "Subject (email)"), f("reason", "Why it was not delivered"), f("missionId", "Mission ID"), f("agent", "AI agent (its key)"), f("agentName", "AI agent")], sample: { channel: "email", messageId: "M-91ac40de", to: "ops@client.example", toName: "Client operations desk", subject: "Planned works on TR-WB-03 tonight · Ref WF-3F9A21", reason: "Not delivered: the recipient's mail server refused it (bounced)", missionId: "WF-3F9A21", agent: "concierge", agentName: "Layla" } },
  // Calls
  { type: "call.started", module: "Calls", title: "A call started", description: "An AI agent answered or placed a phone call, or someone started talking with the walk-up avatar.", fields: CALL_FIELDS, sample: call },
  { type: "call.ended", module: "Calls", title: "A call ended", description: "A call ended: how long it lasted and how it went.", fields: [...CALL_FIELDS, f("durationSec", "Duration (seconds)", "number"), f("connected", "Connected", "boolean"), f("outcome", "Outcome"), f("endReason", "How it ended")], sample: { ...call, durationSec: 192, connected: true, outcome: "completed", endReason: "the other side hung up" } },
  // Human in the loop
  { type: "humanloop.case-opened", module: "Human in the loop", title: "Something waits for a person", description: "An email, an approval or a mission waits for a person: Human in the loop alerts the people its rules name.", fields: [...CASE_FIELDS, f("why", "Why it waits"), f("agent", "AI agent (its key)"), f("agentName", "AI agent"), f("party", "Who it is about"), f("amount", "Amount (QAR)", "number"), f("sourceId", "The email, request or mission it waits on"), f("missionId", "Mission ID")], sample: { caseId: "HL-2B7E01", kind: "approval", title: "Approve purchase orders on its own: approve the emergency splicing crew", why: "Amira asks a person to decide (QAR 42,000)", agent: "finance", agentName: "Amira", party: null, amount: 42000, sourceId: "AR-9C41D2", missionId: "WF-3F9A21" } },
  { type: "humanloop.case-taken", module: "Human in the loop", title: "A person took an item", description: "A person took something that waited for them: in Microsoft Teams, in the app, by replying to the alert or on the phone.", fields: [...CASE_FIELDS, f("takenBy", "Taken by"), f("via", "Where: teams, app, email or phone"), f("note", "Their note"), f("minutesWaiting", "Minutes it waited", "number"), f("missionId", "Mission ID")], sample: { caseId: "HL-2B7E01", kind: "approval", title: "Approve purchase orders on its own: approve the emergency splicing crew", takenBy: "Hamad Saleh", via: "teams", note: "Looking at it now", minutesWaiting: 6, missionId: "WF-3F9A21" } },
  { type: "humanloop.case-resolved", module: "Human in the loop", title: "An item was resolved", description: "Something that waited for a person was dealt with: decided, handled or moved on.", fields: [...CASE_FIELDS, f("resolution", "How it was resolved"), f("resolvedBy", "Resolved by"), f("minutesOpen", "Minutes it was open", "number"), f("missionId", "Mission ID")], sample: { caseId: "HL-2B7E01", kind: "approval", title: "Approve purchase orders on its own: approve the emergency splicing crew", resolution: "Approved by Hamad Saleh in Microsoft Teams", resolvedBy: "Hamad Saleh", minutesOpen: 9, missionId: "WF-3F9A21" } },
  // Monitoring
  { type: "monitoring.incident-opened", module: "Monitoring", title: "A service stopped working", description: "Monitoring & alerts opened an incident: a service failed its checks in a row.", fields: MONITORING_FIELDS, sample: monitoring },
  { type: "monitoring.incident-escalated", module: "Monitoring", title: "A degraded service is now down", description: "An incident's service went from degraded to down: it is critical now.", fields: MONITORING_FIELDS, sample: monitoring },
  { type: "monitoring.incident-resolved", module: "Monitoring", title: "A service works again", description: "An incident closed: its service passed its checks again.", fields: [...MONITORING_FIELDS, f("minutes", "Minutes it lasted", "number")], sample: { ...monitoring, state: "ok", detail: "Dynamics 365 answers again", minutes: 23 } },
  // AI control center
  { type: "ai.budget-threshold", module: "AI control center", title: "The AI budget reached a threshold", description: "This month's estimated AI spend reached one of the thresholds set in Admin › AI control center › Budget. It fires once a month for each threshold.", fields: AI_BUDGET_FIELDS, sample: { threshold: 80, pct: 81.4, spentUsd: 325.6, monthlyUsd: 400, forecastUsd: 468.2, month: "2026-11", atLimit: "economy" } },
  { type: "ai.limit-reached", module: "AI control center", title: "A part of the app may not use AI", description: "A part of the app was refused AI: switched off, paused, its daily token cap, the daily cap for every part, or the month's budget spent. It fires once a day for each part and reason.", fields: AI_LIMIT_FIELDS, sample: { workload: "reports", label: "Operations reports and briefs", reason: "daily-cap", message: "“Operations reports and briefs” used its 200,000 AI tokens for today: it carries on tomorrow (Admin › AI control center › Workloads)" } },
  // Guardrails
  {
    type: "guardrail.triggered",
    module: "Guardrails",
    title: "A guardrail stepped in",
    description: "One of the organisation's guardrails blocked an AI agent's action, sent it to a person or removed data before it left.",
    fields: [f("policyId", "Guardrail ID"), f("policy", "Guardrail"), f("effect", "Effect: deny, ask or redact"), f("agent", "AI agent (its key)"), f("agentName", "AI agent"), f("op", "Operation"), f("what", "What the agent tried"), f("amount", "Amount (QAR)", "number"), f("missionId", "Mission ID"), f("kind", "Where: gate, action, tool or screen")],
    sample: { policyId: "GR-5E1C77", policy: "Spend above QAR 25,000 needs the duty manager", effect: "ask", agent: "finance", agentName: "Amira", op: "po.approve", what: "approve the emergency splicing crew from Gulf FiberWorks", amount: 42000, missionId: "WF-3F9A21", kind: "gate" },
  },
  { type: "guardrail.autonomy-paused", module: "Guardrails", title: "Autonomy was paused", description: "A person paused every AI agent's autonomy: every action waits for a person until it resumes.", fields: [f("by", "Paused by"), f("reason", "Why")], sample: { by: "Hamad Saleh", reason: "Major incident: every action goes through the duty manager" } },
  { type: "guardrail.autonomy-resumed", module: "Guardrails", title: "Autonomy resumed", description: "A person resumed the AI agents' autonomy.", fields: [f("by", "Resumed by"), f("detail", "How long it was paused")], sample: { by: "Hamad Saleh", detail: "Paused since 06:10" } },
  // Goals, Foresight, Decision Room
  {
    type: "goal.at-risk",
    module: "Goals",
    title: "A goal is at risk",
    description: "A goal's measure is heading off its target, or is off it. It fires when the goal falls behind and again when it goes off track.",
    fields: [f("goalId", "Goal ID"), f("goal", "Goal"), f("metric", "Measure"), f("value", "Value now", "number"), f("target", "Target", "number"), f("status", "Status: at_risk or off_track"), f("forecast", "Where it is heading", "number"), f("owner", "Owner AI agent (its key)"), f("ownerName", "Owner AI agent"), f("drivers", "Items driving it", "number"), f("topDriver", "The main one")],
    sample: { goalId: "GO-1A2B3C", goal: "No more than 3 orders at risk this week", metric: "Service orders at risk of missing their committed date", value: 4, target: 3, status: "off_track", forecast: 5, owner: "frontoffice", ownerName: "Reem", drivers: 4, topDriver: "SO-26-4100 · Vodafone Qatar" },
  },
  {
    type: "prediction.raised",
    module: "Foresight",
    title: "Foresight predicts a risk",
    description: "Foresight raised a new prediction: what is likely to happen, how likely and what it would cost.",
    fields: [f("predictionId", "Prediction ID"), f("kind", "Kind"), f("title", "Prediction"), f("detail", "Detail"), f("severity", "Severity: critical, warning or watch"), f("probability", "Probability (0 to 1)", "number"), f("expectedAt", "Expected by", "date"), f("owner", "Owner AI agent (its key)"), f("ownerName", "Owner AI agent"), f("entityKind", "About: ticket, order, trunk…"), f("entityId", "Its ID"), f("valueQar", "Value at stake (QAR)", "number"), f("source", "Where it comes from")],
    sample: { predictionId: "FX-7E2D19", kind: "sla-breach", title: "TT-26-18241 for Ooredoo Qatar will miss its repair deadline (14:30)", detail: "Splice failure on TR-WB-03. Critical SLA: restore by 14:30; the field team expects 15:10.", severity: "warning", probability: 0.78, expectedAt: "2026-11-27T11:30:00.000Z", owner: "transport", ownerName: "Karim", entityKind: "ticket", entityId: "TT-26-18241", valueQar: 23500, source: "Service assurance · SLA clocks" },
  },
  { type: "decision.ready", module: "Decision Room", title: "A decision is ready for a person", description: "The Decision Room's panel of AI agents weighed the options and recommends one: a person decides.", fields: [f("decisionId", "Decision ID"), f("title", "Decision"), f("recommendation", "Recommended option (A, B…)"), f("recommendationTitle", "Recommended option"), f("confidence", "Confidence (0 to 1)", "number"), f("options", "Options weighed", "number"), f("incident", "Incident it is about")], sample: { decisionId: "DR-6F0A12", title: "MI-26-0412: Fibre cut on TR-WB-03", recommendation: "B", recommendationTitle: "Contractor splicing now, critical circuits patched first", confidence: 0.72, options: 3, incident: "MI-26-0412" } },
  { type: "decision.made", module: "Decision Room", title: "A decision was made", description: "A person chose one of the Decision Room's options: the AI Orchestrator plans it with them.", fields: [f("decisionId", "Decision ID"), f("title", "Decision"), f("option", "Option chosen (A, B…)"), f("optionTitle", "Option chosen"), f("by", "Decided by"), f("followedRecommendation", "The panel's recommendation", "boolean"), f("costQar", "Its cost (QAR)", "number"), f("restoreHours", "Hours to restore", "number"), f("note", "Their note")], sample: { decisionId: "DR-6F0A12", title: "MI-26-0412: Fibre cut on TR-WB-03", option: "B", optionTitle: "Contractor splicing now, critical circuits patched first", by: "Hamad Saleh", followedRecommendation: true, costQar: 42000, restoreHours: 5, note: null } },
  // Orders (Telecommunications)
  {
    type: "order.received",
    module: "Orders",
    title: "A service order was received",
    description: "A client's new service order entered the platform: from Dynamics 365 through the order intake, an operator's BSS (TM Forum TMF622) or the console. Telecommunications edition.",
    fields: [...ORDER_FIELDS, f("client", "Client ID"), f("product", "Product"), f("channel", "Where it came from"), f("externalId", "The order's own reference"), f("stage", "Stage"), f("committedAt", "Committed date", "date"), f("mrc", "Monthly charge (QAR)", "number")],
    sample: { orderId: "SO-26-4100", clientName: "Vodafone Qatar", title: "Vodafone: P2P 2 fibres, West Bay ↔ Lusail", client: "ACC-VFQ", product: "P2P, 2 fibres", channel: "Dynamics 365", externalId: "SO-26-4100", stage: "Quoted", committedAt: "2026-12-11T09:00:00.000Z", mrc: 6200 },
  },
  {
    type: "order.updated",
    module: "Orders",
    title: "A service order moved on",
    description: "A service order moved to its next stage, or its process moved on (started, waiting for approval, approved, rejected, completed, needs a person, could not start). Telecommunications edition.",
    fields: [...ORDER_FIELDS, f("change", "What changed"), f("stage", "Stage"), f("status", "Status"), f("detail", "Detail"), f("process", "Process that runs it"), f("missionId", "Mission ID")],
    sample: { orderId: "SO-26-4100", clientName: "Vodafone Qatar", title: "Vodafone: P2P 2 fibres, West Bay ↔ Lusail", change: "waiting-approval", stage: null, status: "waiting_approval", detail: "Waiting for the commercial manager's approval of the quote", process: "New service order (from Dynamics 365)", missionId: "WF-8D21C4" },
  },
  // Network
  {
    type: "alarm.raised",
    module: "Network",
    title: "A monitoring alarm was raised",
    description: "A monitoring system's alarm arrived (email, SMS, TMF642, the network twin or the console): it started or joined its runbook, or waits for a person.",
    fields: [f("alarmId", "Alarm ID"), f("severity", "Severity: critical, major, minor or warning"), f("text", "The alarm"), f("channel", "Arrived by"), f("from", "From"), f("runbook", "Runbook"), f("status", "Status: started, joined, held or no_runbook"), f("missionId", "Mission ID"), f("agent", "AI agent (its key)"), f("agentName", "AI agent")],
    sample: { alarmId: "ALM-3C9E02", severity: "critical", text: "CRITICAL ALARM · RFTS/OTDR: LOS on trunk TR-WB-03 (West Bay → Lusail), 96 fibres. OTDR break at 2.41 km from West Bay, near MH-114.", channel: "Network twin", from: "Live Operations", runbook: "Fibre cut: restore the trunk", status: "started", missionId: "WF-3F9A21", agent: "operations", agentName: "Yousef" },
  },
  { type: "incident.opened", module: "Network", title: "A network incident opened", description: "The network twin detected a fault: a fibre cut, a degrading fibre, digging near a cable, water in a closure or a site on batteries. Telecommunications edition.", fields: INCIDENT_FIELDS, sample: incident },
  { type: "incident.updated", module: "Network", title: "A network incident moved on", description: "A network incident's runbook started (or could not): its mission is the correlation ID. Telecommunications edition.", fields: INCIDENT_FIELDS, sample: { ...incident, runbook: "Fibre cut: restore the trunk", missionId: "WF-3F9A21" } },
  { type: "incident.resolved", module: "Network", title: "A network incident was resolved", description: "The repair is done: the cable, closure or site is back to normal. Telecommunications edition.", fields: [...INCIDENT_FIELDS, f("minutes", "Minutes it lasted", "number")], sample: { ...incident, status: "resolved", runbook: "Fibre cut: restore the trunk", missionId: "WF-3F9A21", minutes: 274 } },
  // Integration Hub
  {
    type: "signal.received",
    module: "Integration Hub",
    title: "A business system sent a signal",
    description: "A connected system's signal arrived (Integration Hub › Webhooks & signals) and was mapped to work: what the agents did with it.",
    fields: [f("signalId", "Signal ID"), f("connector", "Connector (its key)"), f("connectorName", "Connector"), f("title", "Signal"), f("status", "Status: acted, planned, noted or failed"), f("kind", "Work it became"), f("agent", "AI agent"), f("missionId", "Mission ID"), f("record", "Record it created"), f("by", "Sent as"), f("test", "A test signal", "boolean")],
    sample: { signalId: "SG-5A0C3E", connector: "itsm", connectorName: "ServiceNow (a client's IT service desk)", title: "INC0041127 · Link to Lusail data centre down", status: "planned", kind: "plan", agent: "Layla", missionId: null, record: null, by: "ServiceNow integration", test: false },
  },
  // Knowledge
  { type: "knowledge.source-indexed", module: "Knowledge", title: "A knowledge source is ready", description: "A website, document or note was read and indexed: the AI agents find its passages from now on.", fields: [f("sourceId", "Source ID"), f("name", "Source"), f("kind", "Kind: website, file or text"), f("audience", "Who may use it: internal or public"), f("passages", "Passages", "number"), f("pages", "Pages", "number"), f("chars", "Characters", "number"), f("address", "Website or file"), f("warnings", "Warnings", "number")], sample: { sourceId: "KS-0D4F21", name: "Service Levels & Service Credits annex", kind: "file", audience: "internal", passages: 48, pages: 1, chars: 61240, address: "SLA-annex-2026.pdf", warnings: 0 } },
  { type: "knowledge.source-failed", module: "Knowledge", title: "A knowledge source could not be read", description: "A website, document or note could not be read or indexed, with the reason.", fields: [f("sourceId", "Source ID"), f("name", "Source"), f("kind", "Kind: website, file or text"), f("audience", "Who may use it: internal or public"), f("error", "Why")], sample: { sourceId: "KS-0D4F22", name: "qnbn.qa", kind: "website", audience: "public", error: "No readable text was found in it" } },
  // Designer
  { type: "process.saved", module: "Designer", title: "A process was saved", description: "A designed process was created or changed in the Designer.", fields: [f("processId", "Process ID"), f("name", "Process"), f("version", "Version", "number"), f("leadAgent", "Lead AI agent (its key)"), f("trigger", "How it starts"), f("steps", "Steps", "number")], sample: { processId: "SC-7C21D0", name: "Fibre cut: restore the trunk", version: 7, leadAgent: "operations", trigger: "signal", steps: 12 } },
  // Access management
  { type: "access.changed", module: "Access management", title: "Access changed", description: "A role, a role assignment, the designated approvers or an AI agent's permissions changed (from the audit trail).", fields: [f("area", "Area: roles, assignments, approvers or agent access"), f("action", "What changed"), f("target", "Who or what"), f("detail", "Detail"), f("auditId", "Audit entry ID")], sample: { area: "assignments", action: "Assigned NOC Duty Manager", target: "Mariam Noor", detail: "time-bound until 28 Nov 18:00 · “Night shift cover”", auditId: "AU-7B21E0" } },
  // Microsoft Teams
  { type: "teams.message", module: "Microsoft Teams", title: "A person wrote to the AI workforce in Teams", description: "Someone wrote to the platform's app in Microsoft Teams (or Microsoft 365 Copilot Chat).", fields: [f("from", "From"), f("upn", "Their account"), f("text", "What they wrote"), f("agent", "AI agent they wrote to (its key)"), f("agentName", "AI agent they wrote to"), f("copilot", "Written in Microsoft 365 Copilot", "boolean")], sample: { from: "Hamad Saleh", upn: "hamad.saleh@qnbn.qa", text: "@Yousef what is the ETA on TR-WB-03?", agent: "operations", agentName: "Yousef", copilot: false } },
  // Platform actions
  { type: "action.completed", module: "Platform actions", title: "A platform action ran", description: "A platform action did its work, run by a designed process, an AI agent, the AI Orchestrator, the assistant, Microsoft 365 Copilot or a person.", fields: ACTION_FIELDS, sample: { runId: "PA-1F2E3D4C", action: "crm.case-update", title: "Update a CRM case", module: "CRM", risk: "write", via: "designer", agent: "operations", agentName: "Yousef", status: "done", summary: "Case CAS-01234 updated: restoration in progress", missionId: "WF-3F9A21", jobId: null, step: "s4", practice: false, ms: 840, by: null } },
  { type: "action.failed", module: "Platform actions", title: "A platform action did not run", description: "A platform action did not do its work: its inputs were refused, the person's role or the agent's permissions did not allow it, it needs a person's approval, it is not available, or it failed.", fields: ACTION_FIELDS, sample: { runId: "PA-9A8B7C6D", action: "message.email", title: "Send an email", module: "Messages", risk: "send", via: "agent", agent: "concierge", agentName: "Layla", status: "blocked", summary: "Blocked: the guardrail “No client emails at night” (GR-2C1A90)", missionId: "WF-3F9A21", jobId: "AJ-7C21D0", step: null, practice: false, ms: 12, by: null } },
  // The platform and its webhooks
  { type: "platform.started", module: "Platform", title: "The platform started", description: "The platform started (a deployment, a restart or a new revision) and publishes its events.", fields: [f("edition", "Edition (its key)"), f("editionName", "Edition"), f("product", "Product"), f("address", "Its address"), f("eventTypes", "Event types", "number")], sample: { edition: "telecom", editionName: "Telecommunications", product: "QNBN AI Workforce", address: "https://workforce.qnbn.qa", eventTypes: 43 } },
  { type: "webhook.test", module: "Outbound webhooks", title: "A test event", description: "The Test button of an outbound webhook: sent to that subscription only.", fields: [f("subscriptionId", "Subscription ID"), f("name", "Subscription"), f("message", "Message")], sample: { subscriptionId: "WH-4E8A10", name: "ServiceNow: missions that need a person", message: "A test event from the Integration Hub: the receiver works when it answers 2xx and the signature checks out." } },
  { type: "webhook.paused", module: "Outbound webhooks", title: "An outbound webhook paused", description: "An outbound webhook's deliveries failed 20 times in a row: it pauses until a Global Administrator resumes it.", fields: [f("subscriptionId", "Subscription ID"), f("name", "Subscription"), f("failures", "Failures in a row", "number"), f("lastError", "The last error")], sample: { subscriptionId: "WH-4E8A10", name: "ServiceNow: missions that need a person", failures: 20, lastError: "HTTP 503: Service Unavailable" } },
];

/** Defines every type in the catalog (the routes do it at startup, so the catalog is complete before the wiring runs). */
export function defineEventTypes() {
  for (const def of EVENT_TYPES) platformEvents.define(def);
  return EVENT_TYPES.length;
}

// ---------- helpers ----------

/** Keys already published (or there before the wiring started): the oldest are forgotten beyond `limit`. */
class Seen {
  #keys = new Set();
  constructor(limit = 20_000) {
    this.limit = limit;
  }

  has(key) {
    return this.#keys.has(key);
  }

  /** True when the key is new. */
  add(key) {
    if (key === null || key === undefined || this.#keys.has(key)) return false;
    this.#keys.add(key);
    if (this.#keys.size > this.limit) this.#keys.delete(this.#keys.values().next().value);
    return true;
  }
}

function context(m) {
  const warned = new Set();
  const warn = (label, error) => {
    if (warned.has(label)) return;
    warned.add(label);
    console.error(`[events] ${label}: ${error?.message ?? error}`);
  };
  // A listener never throws into the module that emits (a mission's save, a delivery report): it logs once instead.
  const listen = (emitter, name, handler, label = name) => {
    if (typeof emitter?.on !== "function") return () => {};
    const safe = (...args) => {
      try {
        handler(...args);
      } catch (error) {
        warn(label, error);
      }
    };
    emitter.on(name, safe);
    return () => (emitter.off ?? emitter.removeListener)?.call(emitter, name, safe);
  };
  const safe = (fn, fallback = null) => {
    try {
      return fn() ?? fallback;
    } catch {
      return fallback;
    }
  };
  const agentName = (key) => (key ? (m.AGENTS?.[key]?.name ?? String(key)) : null);
  const agent = (key, name = null) => (key ? { kind: "agent", name: name ?? agentName(key), id: key } : null);
  return { listen, safe, warn, agentName, agent };
}

const publish = (type, data, meta) => platformEvents.publish(type, data, meta);

// ---------- missions (server/workflows.js) ----------

const WAITING = new Set(["needs_attention", "awaiting_approval"]);
const ENDED = { completed: "mission.completed", failed: "mission.failed", rejected: "mission.failed", cancelled: "mission.cancelled" };

function missionData(w, ctx) {
  const designed = w.type === "custom";
  return {
    missionId: w.id,
    process: clip((designed ? w.data?.scenario?.name : null) ?? w.label ?? w.type, 160) || null,
    processId: designed ? (w.data?.scenarioId ?? null) : (w.type ?? null),
    agent: w.lead ?? null,
    agentName: ctx.agentName(w.lead),
    status: w.status ?? null,
    trigger: w.trigger ?? null,
    about: clip(w.guestName, 160) || null,
    startedBy: w.startedBy?.name ?? null,
    summary: snippet(w.statusText) || null,
    practice: Boolean(w.data?.autopilot),
  };
}

function publishMission(type, w, ctx) {
  const data = missionData(w, ctx);
  const name = data.process ?? w.id;
  const told = data.summary ? `: ${snippet(data.summary, 160)}` : "";
  const summary = {
    "mission.started": `${data.agentName ?? "An AI agent"} started “${name}”${data.about ? ` for ${data.about}` : ""} (${w.id})`,
    "mission.waiting": `“${name}” ${w.status === "awaiting_approval" ? "waits for an approval" : "needs a person"}${told}`,
    "mission.completed": `“${name}” completed${told}`,
    "mission.failed": `“${name}” ${w.status === "rejected" ? "was declined" : "failed"}${told}`,
    "mission.cancelled": `“${name}” was cancelled (${w.id})`,
  }[type];
  const actor = type === "mission.started" && data.startedBy ? { kind: "person", name: data.startedBy } : type === "mission.cancelled" ? null : ctx.agent(w.lead, data.agentName);
  const payload = type === "mission.waiting" ? { ...data, waitingFor: w.status === "awaiting_approval" ? "approval" : "person" } : data;
  publish(type, payload, { subject: { kind: "mission", id: w.id, name: clip(w.title || name, 160) }, actor, correlationId: w.id, summary });
}

function wireMissions({ workflows }, ctx) {
  if (!workflows) return [];
  // Each mission's last status, and the endings already published (a mission put back on hold ends once).
  const states = new Map();
  const remember = (id, state) => {
    states.set(id, state);
    if (states.size > 20_000) states.delete(states.keys().next().value);
  };
  for (const w of ctx.safe(() => workflows.list(), [])) remember(w.id, { status: w.status, ended: new Set(ENDED[w.status] ? [ENDED[w.status]] : []) });
  return [
    ctx.listen(
      workflows,
      "workflow",
      (w) => {
        if (!w?.id) return;
        let state = states.get(w.id);
        if (!state) {
          state = { status: null, ended: new Set() };
          remember(w.id, state);
          publishMission("mission.started", w, ctx);
        }
        if (w.status === state.status) return;
        state.status = w.status;
        if (WAITING.has(w.status)) publishMission("mission.waiting", w, ctx);
        const ended = ENDED[w.status];
        if (ended && !state.ended.has(ended)) {
          state.ended.add(ended);
          publishMission(ended, w, ctx);
        }
      },
      "missions",
    ),
  ];
}

// ---------- approvals (server/agent-access.js) ----------

function wireApprovals({ agentAccess }, ctx) {
  if (!agentAccess) return [];
  const asked = new Seen(5_000);
  const decided = new Seen(5_000);
  const base = (r) => ({ requestId: r.id, agent: r.agent ?? null, agentName: r.agentName ?? ctx.agentName(r.agent), op: r.op ?? null, opLabel: r.opLabel ?? null, what: snippet(r.what) || null, amount: numberOr(r.amount), missionId: r.missionId ?? null, kind: r.kind ?? null, guardrail: r.guardrail?.name ?? null, practice: Boolean(r.practice) });
  const subject = (r) => ({ kind: "approval", id: r.id, name: clip(r.what, 160) });
  return [
    ctx.listen(
      agentAccess,
      "request",
      (r) => {
        if (!r?.id || !asked.add(r.id)) return;
        const data = base(r);
        publish("approval.requested", data, { subject: subject(r), actor: ctx.agent(r.agent, data.agentName), correlationId: r.missionId ?? null, summary: `${data.agentName ?? "An AI agent"} asks to ${clip(r.what, 160)}${money(data.amount)}: a person decides` });
      },
      "approval requests",
    ),
    ctx.listen(
      agentAccess,
      "decided",
      (r) => {
        if (!r?.id || !decided.add(r.id)) return;
        const decision = r.status === "approved" ? "approved" : r.status === "declined" ? "declined" : "expired";
        const data = { ...base(r), decision, by: r.decidedBy ?? null, via: r.via ?? null, comment: snippet(r.comment) || null };
        // A request the platform closed (the mission was cancelled, the app restarted) names a reason, not a person.
        const byPlatform = decision === "expired" || /^[a-z]/.test(String(r.decidedBy ?? ""));
        const actor = byPlatform ? { kind: "system", name: clip(r.decidedBy, 80) || "The platform" } : { kind: "person", name: r.decidedBy ?? null, id: r.decider?.id ?? r.decider?.upn ?? null };
        const summary = byPlatform
          ? `No longer waiting (${clip(r.decidedBy, 60) || decision}): ${data.agentName ?? "an AI agent"} asked to ${clip(r.what, 140)}`
          : `${r.decidedBy} ${decision} ${data.agentName ?? "an AI agent"}'s request to ${clip(r.what, 140)}${money(data.amount)}${r.via === "teams" ? " in Microsoft Teams" : r.via === "email" ? " by email" : ""}`;
        publish("approval.decided", data, { subject: subject(r), actor, correlationId: r.missionId ?? null, summary });
      },
      "approval decisions",
    ),
  ];
}

// ---------- messages (server/inbox.js, sms.js, whatsapp.js, mailer.js) ----------

const CHANNEL_WORD = { email: "Email", sms: "SMS", whatsapp: "WhatsApp message" };

function publishReceived(channel, msg) {
  const who = msg.name ? `${msg.name} (${msg.phone})` : (msg.phone ?? "an unknown number");
  const data =
    channel === "sms"
      ? { messageId: msg.id, from: msg.phone ?? null, name: msg.name ?? null, snippet: snippet(msg.text) || null, verified: msg.verified?.guestName ?? null, via: msg.via ?? "acs", keyword: msg.kind === "keyword", test: Boolean(msg.handset) }
      : { messageId: msg.id, from: msg.phone ?? null, name: msg.name ?? null, snippet: snippet(msg.text) || null, kind: msg.kind ?? "text", verified: msg.verified?.guestName ?? null, line: msg.line ?? null };
  publish(`${channel}.received`, data, { subject: { kind: channel, id: msg.id, name: msg.name ?? msg.phone ?? null }, actor: { kind: "person", name: msg.name ?? msg.phone ?? null, id: msg.phone ?? null }, summary: `${channel === "sms" ? "SMS" : "WhatsApp message"} from ${who}: “${snippet(msg.text, 120)}”` });
}

function publishFailed(channel, msg, ctx) {
  const email = channel === "email";
  const to = email ? (msg.deliveredTo ?? msg.to?.email ?? null) : (msg.phone ?? null);
  const toName = email ? (msg.to?.name ?? null) : (msg.name ?? null);
  const data = { channel, messageId: msg.id, to, toName, subject: email ? clip(msg.subject, 300) || null : null, reason: snippet(msg.reason) || "Not delivered", missionId: msg.workflowId ?? null, agent: msg.agentKey ?? null, agentName: ctx.agentName(msg.agentKey) };
  publish("message.failed", data, { subject: { kind: channel, id: msg.id, name: email ? data.subject : (toName ?? to) }, actor: ctx.agent(msg.agentKey, data.agentName), correlationId: data.missionId, summary: `${CHANNEL_WORD[channel]} to ${toName || to || "a contact"} not delivered: ${clip(data.reason, 160)}` });
}

function wireMessages({ inbox, sms, whatsapp, mailer, config }, ctx) {
  const stops = [];
  const failed = new Seen(10_000);
  if (inbox) {
    // An email is published once, when the agents have read it (still "processing" before that).
    const read = new Seen(10_000);
    for (const e of ctx.safe(() => inbox.list(), [])) if (e.status !== "processing") read.add(e.id);
    stops.push(
      ctx.listen(
        inbox,
        "message",
        (e) => {
          if (!e?.id || e.status === "processing" || !read.add(e.id) || e.route === "own") return;
          const from = e.from?.address ?? null;
          const fromName = e.from?.name ?? null;
          const missionId = e.workflowId ?? e.startedMissionId ?? e.missionId ?? null;
          const data = { emailId: e.id, from, fromName, to: config?.email?.mailbox || null, subject: clip(e.subject, 300) || null, snippet: snippet(e.preview ?? e.text) || null, messageId: e.internetMessageId ?? null, missionId, intent: e.triage?.intent ?? null, status: e.status ?? null, test: Boolean(e.test || e.testEmail) };
          publish("email.received", data, { subject: { kind: "email", id: e.id, name: data.subject }, actor: { kind: "person", name: fromName || from, id: from }, correlationId: missionId, summary: `Email from ${fromName || from || "an unknown sender"}: “${clip(e.subject, 140) || "(no subject)"}”` });
        },
        "inbox",
      ),
    );
  }
  for (const [channel, module] of [
    ["sms", sms],
    ["whatsapp", whatsapp],
  ]) {
    if (!module) continue;
    const received = new Seen(10_000);
    for (const msg of ctx.safe(() => module.list(), [])) {
      if (msg.direction === "in") received.add(msg.id);
      if (msg.direction === "out" && msg.status === "failed") failed.add(`${channel}:${msg.id}`);
    }
    stops.push(
      ctx.listen(
        module,
        "message",
        (msg) => {
          if (!msg?.id) return;
          if (msg.direction === "in" && received.add(msg.id)) publishReceived(channel, msg);
          if (msg.direction === "out" && msg.status === "failed" && failed.add(`${channel}:${msg.id}`)) publishFailed(channel, msg, ctx);
        },
        channel,
      ),
    );
  }
  if (mailer) {
    for (const e of ctx.safe(() => mailer.list(), [])) if (e.status === "failed") failed.add(`email:${e.id}`);
    stops.push(ctx.listen(mailer, "email", (e) => e?.id && e.status === "failed" && failed.add(`email:${e.id}`) && publishFailed("email", e, ctx), "mailer"));
  }
  return stops;
}

// ---------- calls (every voice conversation is a CRM conversation: server/crm.js) ----------

const VOICE = new Set(["phone", "inbound", "agent", "concierge"]);

function publishCall(type, c, ctx) {
  const direction = c.channel === "inbound" ? "inbound" : c.channel === "concierge" ? "walk-up" : "outbound";
  const party = clip(c.counterpart ?? (direction === "inbound" ? (c.guestName ?? c.caller) : c.guestName), 160) || null;
  const agentName = c.agentName ?? ctx.agentName(c.agentKey);
  const data = { callId: c.id, direction, party, agent: c.agentKey ?? null, agentName, purpose: clip(c.purposeLabel, 160) || null, missionId: c.workflowId ?? null, standIn: Boolean(c.aiGuest || /AI stand-in/i.test(c.counterpart ?? "")), practice: Boolean(c.simulated) };
  if (type === "call.ended") Object.assign(data, { durationSec: Number(c.durationSec) || 0, connected: Boolean(c.connectedAt), outcome: c.outcome ?? null, endReason: clip(c.endReason, 200) || null });
  const who = party ?? (direction === "walk-up" ? "a visitor" : "the other side");
  const summary =
    type === "call.started"
      ? direction === "inbound"
        ? `${agentName} answered a call from ${who}`
        : direction === "walk-up"
          ? `${agentName} is talking with ${who} at the avatar`
          : `${agentName} is calling ${who}${data.purpose ? ` · ${data.purpose}` : ""}`
      : `${agentName}'s call with ${who} ended${data.connected ? ` after ${duration(data.durationSec)}` : ": not connected"}${data.outcome ? ` · ${words(data.outcome)}` : ""}`;
  publish(type, data, { subject: { kind: "call", id: c.id, name: who }, actor: ctx.agent(c.agentKey, agentName), correlationId: data.missionId, summary });
}

function wireCalls({ crm }, ctx) {
  if (!crm) return [];
  const started = new Seen(50_000);
  const ended = new Seen(50_000);
  for (const c of ctx.safe(() => crm.listConversations(), [])) {
    if (!VOICE.has(c.channel)) continue;
    started.add(c.id);
    if (c.endedAt) ended.add(c.id);
  }
  return [
    ctx.listen(
      crm,
      "conversation",
      (c) => {
        if (!c?.id || !VOICE.has(c.channel)) return;
        if (started.add(c.id)) publishCall("call.started", c, ctx);
        if (c.endedAt && ended.add(c.id)) publishCall("call.ended", c, ctx);
      },
      "calls",
    ),
  ];
}

// ---------- Human in the loop (server/human-loop.js: "case" with opened, taken or resolved) ----------

function wireHumanLoop({ humanLoop, agentAccess, inbox }, ctx) {
  if (!humanLoop) return [];
  const seen = new Seen(5_000);
  const missionOf = (c) => {
    const source = c.source ?? {};
    if (source.type === "mission") return source.id;
    if (source.type === "request") return ctx.safe(() => agentAccess?.get(source.id)?.missionId);
    if (source.type === "inbound") return ctx.safe(() => inbox?.get(source.id)?.workflowId);
    return null;
  };
  const TYPE = { opened: "humanloop.case-opened", taken: "humanloop.case-taken", resolved: "humanloop.case-resolved" };
  return [
    ctx.listen(
      humanLoop,
      "case",
      (change) => {
        const c = change?.case;
        const type = TYPE[change?.type];
        if (!c?.id || !type || c.test) return;
        // A case put back in the queue can be taken again: each take is its own moment.
        const at = change.type === "opened" ? c.createdAt : change.type === "taken" ? c.takenAt : c.resolvedAt;
        if (!seen.add(`${type}:${c.id}:${at ?? ""}`)) return;
        const missionId = missionOf(c);
        const base = { caseId: c.id, kind: c.kind ?? null, title: clip(c.title, 200) || null };
        const meta = { subject: { kind: "case", id: c.id, name: clip(c.title, 160) }, correlationId: missionId };
        if (change.type === "opened") {
          const agentName = ctx.agentName(c.agent);
          publish(type, { ...base, why: snippet(c.why) || null, agent: c.agent ?? null, agentName, party: c.party ?? null, amount: numberOr(c.amount), sourceId: c.source?.id ?? null, missionId }, { ...meta, actor: ctx.agent(c.agent, agentName), summary: `Waiting for a person: ${clip(c.title, 180)}` });
        } else if (change.type === "taken") {
          const by = c.takenBy?.name ?? null;
          publish(type, { ...base, takenBy: by, via: c.takenVia ?? null, note: snippet(c.takenNote) || null, minutesWaiting: minutesBetween(c.createdAt, c.takenAt), missionId }, { ...meta, actor: { kind: "person", name: by, id: c.takenBy?.upn ?? c.takenBy?.id ?? null }, summary: `${by ?? "A person"} took ${c.id}: ${clip(c.title, 160)}` });
        } else {
          publish(type, { ...base, resolution: snippet(c.resolution) || null, resolvedBy: c.resolvedBy ?? null, minutesOpen: minutesBetween(c.createdAt, c.resolvedAt), missionId }, { ...meta, actor: c.resolvedBy ? { kind: "person", name: c.resolvedBy } : { kind: "system", name: "Human in the loop" }, summary: `${c.id} resolved: ${clip(c.resolution, 180) || "no longer waiting"}` });
        }
      },
      "human in the loop",
    ),
  ];
}

// ---------- monitoring (server/system-health.js: "incident" with open, escalate or recovery) ----------

function wireMonitoring({ systemHealth }, ctx) {
  if (!systemHealth) return [];
  const seen = new Seen(5_000);
  const TYPE = { open: "monitoring.incident-opened", escalate: "monitoring.incident-escalated", recovery: "monitoring.incident-resolved" };
  return [
    ctx.listen(
      systemHealth,
      "incident",
      (change) => {
        const i = change?.incident;
        const type = TYPE[change?.kind];
        if (!i?.id || !type || !seen.add(`${type}:${i.id}`)) return;
        const recovered = change.kind === "recovery";
        const data = { incidentId: i.id, service: i.service ?? null, group: i.group ?? null, check: i.check ?? null, severity: i.severity ?? null, state: i.state ?? null, detail: snippet(recovered ? (i.recoveryDetail ?? i.detail) : i.detail) || null, since: i.since ?? null };
        if (recovered) data.minutes = minutesBetween(i.since, i.recoveredAt ?? i.closedAt);
        const summary = recovered ? `${i.service} works again${data.minutes != null ? ` after ${data.minutes} min` : ""}` : change.kind === "escalate" ? `${i.service} is down now: ${clip(i.detail, 160)}` : `${i.service} is ${i.severity === "critical" ? "down" : "degraded"}: ${clip(i.detail, 160)}`;
        publish(type, data, { subject: { kind: "incident", id: i.id, name: i.service ?? null }, actor: { kind: "system", name: "Monitoring & alerts" }, summary });
      },
      "monitoring",
    ),
  ];
}

// ---------- AI control center (server/ai-control.js: aiControl.events "threshold" and "limit", each told once already) ----------

const roundTo = (value, digits) => (Number.isFinite(Number(value)) ? Math.round(Number(value) * 10 ** digits) / 10 ** digits : null);
const usdText = (value) => `USD ${Number(value) >= 100 ? Math.round(Number(value)).toLocaleString("en-US") : (Number(value) || 0).toFixed(2)}`;

function wireAiControl({ aiControl }, ctx) {
  if (!aiControl?.events) return [];
  const actor = { kind: "system", name: "AI control center" };
  return [
    ctx.listen(
      aiControl.events,
      "threshold",
      (e) => {
        if (!e) return;
        const data = { threshold: numberOr(e.threshold), pct: roundTo(e.pct, 1), spentUsd: roundTo(e.spentUsd, 2), monthlyUsd: roundTo(e.monthlyUsd, 2), forecastUsd: roundTo(e.forecastUsd, 2), month: e.month ?? null, atLimit: e.atLimit ?? null };
        publish("ai.budget-threshold", data, { subject: { kind: "ai-budget", id: data.month, name: "AI budget" }, actor, summary: `AI spend reached ${data.threshold}% of this month's budget: ${usdText(e.spentUsd)} of ${usdText(e.monthlyUsd)}, heading for ${usdText(e.forecastUsd)}` });
      },
      "ai budget",
    ),
    ctx.listen(
      aiControl.events,
      "limit",
      (e) => {
        if (!e?.workload) return;
        const data = { workload: e.workload, label: clip(e.label, 120) || e.workload, reason: e.reason ?? null, message: snippet(e.message) || null };
        publish("ai.limit-reached", data, { subject: { kind: "ai-workload", id: data.workload, name: data.label }, actor, summary: `${data.label} may not use AI: ${clip(e.message, 200)}` });
      },
      "ai limits",
    ),
  ];
}

// ---------- guardrails (server/guardrails.js: its ledger) ----------

function wireGuardrails({ guardrails }, ctx) {
  if (!guardrails) return [];
  const seen = new Seen(5_000);
  return [
    ctx.listen(
      guardrails,
      "change",
      (change) => {
        const e = change?.type === "ledger" ? change.entry : null;
        // A guardrail added, changed or deleted is a change of policy (audited), not a guardrail stepping in.
        if (!e?.id || !seen.add(e.id) || e.kind === "policy") return;
        const by = e.by ? { kind: "person", name: e.by } : null;
        if (e.kind === "halt") return publish("guardrail.autonomy-paused", { by: e.by ?? null, reason: snippet(e.reason) || null }, { subject: { kind: "guardrail", id: "HALT", name: "Autonomy paused" }, actor: by, summary: `${e.by ?? "A person"} paused every AI agent's autonomy${e.reason ? `: ${clip(e.reason, 160)}` : ""}` });
        if (e.kind === "resume") return publish("guardrail.autonomy-resumed", { by: e.by ?? null, detail: snippet(e.reason) || null }, { subject: { kind: "guardrail", id: "HALT", name: "Autonomy resumed" }, actor: by, summary: `${e.by ?? "A person"} resumed the AI agents' autonomy` });
        const agentName = e.agentName ?? ctx.agentName(e.agent);
        const data = { policyId: e.policy?.id ?? null, policy: e.policy?.name ?? null, effect: e.mode ?? null, agent: e.agent ?? null, agentName, op: e.op ?? null, what: snippet(e.what) || null, amount: numberOr(e.amount), missionId: e.missionId ?? null, kind: e.kind ?? null };
        const what = data.what ?? e.op ?? "an action";
        const summary = e.mode === "deny" ? `The guardrail “${data.policy}” blocked ${agentName}: ${clip(what, 160)}` : e.mode === "redact" ? `The guardrail “${data.policy}” removed data before ${agentName} sent it: ${clip(e.reason ?? what, 160)}` : `The guardrail “${data.policy}” sent ${agentName}'s action to a person: ${clip(what, 160)}`;
        publish("guardrail.triggered", data, { subject: { kind: "guardrail", id: data.policyId, name: data.policy }, actor: ctx.agent(e.agent, agentName), correlationId: data.missionId, summary });
      },
      "guardrails",
    ),
  ];
}

// ---------- goals (server/goals.js: "change", so each goal's status is compared) ----------

function wireGoals({ goals }, ctx) {
  if (!goals) return [];
  const last = new Map();
  const read = () => ctx.safe(() => goals.view().goals, []);
  for (const g of read()) last.set(g.id, g.state?.status ?? null);
  return [
    ctx.listen(
      goals,
      "change",
      () => {
        for (const g of read()) {
          const status = g.state?.status ?? null;
          const before = last.get(g.id) ?? null;
          last.set(g.id, status);
          // Falling behind, and going off track: not getting better (off track back to at risk).
          if (status === before || !["at_risk", "off_track"].includes(status) || (before === "off_track" && status === "at_risk")) continue;
          const drivers = Array.isArray(g.state?.drivers) ? g.state.drivers : [];
          const data = { goalId: g.id, goal: g.title ?? null, metric: g.metricLabel ?? g.metric ?? null, value: numberOr(g.state?.value), target: numberOr(g.target), status, forecast: numberOr(g.state?.forecast), owner: g.owner ?? null, ownerName: g.ownerName ?? ctx.agentName(g.owner), drivers: drivers.length, topDriver: clip(drivers[0]?.title, 160) || null };
          publish("goal.at-risk", data, { subject: { kind: "goal", id: g.id, name: g.title ?? null }, actor: { kind: "system", name: "Goals" }, summary: `Goal “${g.title}” is ${status === "off_track" ? "off track" : "at risk"}: ${data.value ?? "?"} against a target of ${data.target ?? "?"}` });
        }
      },
      "goals",
    ),
  ];
}

// ---------- Foresight (server/foresight.js: "prediction" once for each new one) ----------

function wireForesight({ foresight }, ctx, { pollPredictionsMs = 5 * 60_000 } = {}) {
  if (!foresight) return [];
  const seen = new Seen(5_000);
  const stops = [
    ctx.listen(
      foresight,
      "prediction",
      (x) => {
        if (!x?.id || !seen.add(x.id)) return;
        const probability = numberOr(x.probability);
        const data = { predictionId: x.id, kind: x.kind ?? null, title: clip(x.title, 240) || null, detail: snippet(x.detail) || null, severity: x.severity ?? null, probability, expectedAt: x.at ?? null, owner: x.owner ?? null, ownerName: x.ownerName ?? ctx.agentName(x.owner), entityKind: x.entity?.kind ?? null, entityId: x.entity?.id ?? null, valueQar: numberOr(x.impact?.valueQar), source: x.source ?? null };
        publish("prediction.raised", data, { subject: { kind: "prediction", id: x.id, name: data.title }, actor: { kind: "system", name: "Foresight" }, summary: `Foresight: ${clip(x.title, 180)}${probability != null ? ` (${Math.round(probability * 100)}% likely)` : ""}` });
      },
      "foresight",
    ),
  ];
  // Predictions are worked out when someone looks (and by Foresight's autopilot): a look every few minutes raises new ones.
  if (pollPredictionsMs > 0 && typeof foresight.predictions === "function") {
    const timer = setInterval(() => Promise.resolve(ctx.safe(() => foresight.predictions())).catch(() => {}), pollPredictionsMs);
    timer.unref?.();
    stops.push(() => clearInterval(timer));
  }
  return stops;
}

// ---------- the Decision Room (server/decision-room.js: "session" with each status) ----------

function wireDecisions({ decisionRoom }, ctx) {
  if (!decisionRoom) return [];
  const ready = new Seen(2_000);
  const made = new Seen(2_000);
  for (const s of ctx.safe(() => decisionRoom.list(), [])) {
    if (["ready", "decided"].includes(s.status)) ready.add(s.id);
    if (s.status === "decided" || s.decision) made.add(s.id);
  }
  return [
    ctx.listen(
      decisionRoom,
      "session",
      (change) => {
        if (!change?.id || !["ready", "decided"].includes(change.status)) return;
        const s = ctx.safe(() => decisionRoom.get(change.id));
        if (!s) return;
        const subject = { kind: "decision", id: s.id, name: clip(s.title, 160) };
        if (change.status === "ready" && ready.add(s.id)) {
          const rec = s.recommendation ?? {};
          const option = (s.options ?? []).find((o) => o.id === rec.option);
          publish("decision.ready", { decisionId: s.id, title: s.title ?? null, recommendation: rec.option ?? null, recommendationTitle: option?.title ?? null, confidence: numberOr(rec.confidence), options: (s.options ?? []).length, incident: s.subject?.incident ?? null }, { subject, actor: { kind: "system", name: "Decision Room" }, summary: `Decision ${s.id} is ready for a person: the panel recommends option ${rec.option ?? "?"}${option ? ` (${clip(option.title, 100)})` : ""}` });
        }
        if (change.status === "decided" && s.decision && made.add(s.id)) {
          ready.add(s.id);
          const d = s.decision;
          const option = (s.options ?? []).find((o) => o.id === d.option);
          publish("decision.made", { decisionId: s.id, title: s.title ?? null, option: d.option ?? null, optionTitle: d.title ?? option?.title ?? null, by: d.by?.name ?? null, followedRecommendation: Boolean(d.followedRecommendation), costQar: numberOr(option?.metrics?.costQar), restoreHours: numberOr(option?.metrics?.restoreHours), note: snippet(d.note) || null }, { subject, actor: { kind: "person", name: d.by?.name ?? null, id: d.by?.upn ?? null }, summary: `${d.by?.name ?? "A person"} chose option ${d.option} for “${clip(s.title, 120)}”${d.followedRecommendation ? " (the panel's recommendation)" : ""}` });
        }
      },
      "decisions",
    ),
  ];
}

// ---------- orders (server/qnbn.js "order", server/order-intake.js "milestone"; Telecommunications) ----------

const INTAKE_CHANGE = { started: "process-started", waiting_approval: "waiting-approval", approved: "approved", rejected: "rejected", completed: "process-completed", attention: "needs-person", cancelled: "cancelled", retrying: "retrying", failed: "could-not-start" };
const INTAKE_WORDS = { started: "its process started", waiting_approval: "waits for an approval", approved: "approved", rejected: "rejected", completed: "its process completed", attention: "needs a person", cancelled: "its process was cancelled", retrying: "could not start yet", failed: "could not start: left for a person" };

function wireOrders({ qnbn, orderIntake }, ctx) {
  const stops = [];
  const seen = new Seen(10_000);
  if (qnbn) {
    stops.push(
      ctx.listen(
        qnbn,
        "order",
        (change) => {
          const o = change?.order;
          // The orders the platform received (the generated history of earlier orders moves on by itself: not news).
          if (!o?.id || !o.live || !seen.add(`${change.type}:${o.id}:${o.stage ?? ""}`)) return;
          const subject = { kind: "order", id: o.id, name: clip(o.title, 160) };
          if (change.type === "opened") {
            const data = { orderId: o.id, clientName: o.clientName ?? null, title: clip(o.title, 200) || null, client: o.client ?? null, product: o.productName ?? o.product ?? null, channel: clip(o.channel, 120) || null, externalId: o.externalId ?? null, stage: o.stage ?? null, committedAt: o.committedAt ?? null, mrc: numberOr(o.mrc) };
            publish("order.received", data, { subject, actor: { kind: "system", name: data.channel ?? "Order intake" }, summary: `New order ${o.id} from ${o.clientName ?? o.client}: ${clip(o.title, 140)}` });
          } else if (["advanced", "completed"].includes(change.type)) {
            const data = { orderId: o.id, clientName: o.clientName ?? null, title: clip(o.title, 200) || null, change: change.type === "completed" ? "completed" : "stage", stage: o.stage ?? null, status: o.status ?? null, detail: change.type === "completed" ? "Handed over: the service is live" : `Now at ${o.stage}`, process: null, missionId: null };
            publish("order.updated", data, { subject, actor: o.movedBy ? { kind: "person", name: o.movedBy } : null, summary: change.type === "completed" ? `${o.id} for ${o.clientName ?? o.client} is handed over: the service is live` : `${o.id} for ${o.clientName ?? o.client} moved to ${o.stage}` });
          }
        },
        "orders",
      ),
    );
  }
  if (orderIntake) {
    stops.push(
      ctx.listen(
        orderIntake,
        "milestone",
        (entry, e = {}) => {
          const change = INTAKE_CHANGE[entry?.kind];
          if (!change || !seen.add(`intake:${entry.key}:${entry.kind}:${entry.at}`)) return;
          const orderId = entry.orderId ?? e.orderId ?? entry.key;
          const missionId = entry.missionId ?? e.missionId ?? null;
          const data = { orderId, clientName: e.clientName ?? null, title: clip(e.title, 200) || null, change, stage: null, status: e.state ?? entry.kind, detail: snippet(entry.text) || null, process: e.process ?? null, missionId };
          publish("order.updated", data, { subject: { kind: "order", id: orderId, name: clip(e.title, 160) || orderId }, actor: { kind: "system", name: "Order intake" }, correlationId: missionId, summary: `${orderId}${e.clientName ? ` for ${e.clientName}` : ""} ${INTAKE_WORDS[entry.kind]}${entry.text ? `: ${clip(entry.text, 140)}` : ""}` });
        },
        "order intake",
      ),
    );
  }
  return stops;
}

// ---------- the network (server/network-alarms.js "alarm", server/network-twin.js "incident") ----------

function wireNetwork({ networkAlarms, networkTwin }, ctx) {
  const stops = [];
  if (networkAlarms) {
    const seen = new Seen(5_000);
    stops.push(
      ctx.listen(
        networkAlarms,
        "alarm",
        (a) => {
          if (!a?.id || !seen.add(a.id)) return;
          const agentName = ctx.agentName(a.agent);
          const data = { alarmId: a.id, severity: a.severity ?? null, text: snippet(a.text) || null, channel: a.channelLabel ?? a.channel ?? null, from: a.from ?? null, runbook: a.scenarioName ?? null, status: a.status ?? null, missionId: a.missionId ?? null, agent: a.agent ?? null, agentName };
          publish("alarm.raised", data, { subject: { kind: "alarm", id: a.id, name: clip(a.text, 120) }, actor: { kind: "system", name: a.from ?? a.channelLabel ?? "Monitoring" }, correlationId: data.missionId, summary: `${a.severityLabel ?? a.severity ?? "An"} alarm: ${clip(a.text, 120)} · ${clip(a.statusText, 120)}` });
        },
        "alarms",
      ),
    );
  }
  if (networkTwin) {
    const seen = new Seen(5_000);
    const TYPE = { opened: "incident.opened", updated: "incident.updated", resolved: "incident.resolved" };
    stops.push(
      ctx.listen(
        networkTwin,
        "incident",
        (change) => {
          const i = change?.incident;
          const type = TYPE[change?.type];
          if (!i?.id || !type) return;
          const key = type === "incident.updated" ? `${type}:${i.id}:${i.missionId ?? ""}:${i.runbookStatus ?? ""}` : `${type}:${i.id}`;
          if (!seen.add(key)) return;
          const data = { incidentId: i.id, kind: i.kind ?? null, label: i.label ?? null, title: clip(i.title, 200) || null, target: i.target ?? null, km: numberOr(i.km), circuitsDown: Array.isArray(i.impact?.down) ? i.impact.down.length : null, circuitsRerouted: Array.isArray(i.impact?.rerouted) ? i.impact.rerouted.length : null, clients: Array.isArray(i.impact?.clients) ? i.impact.clients.slice(0, 20) : [], status: i.status ?? null, runbook: i.runbook ?? null, missionId: i.missionId ?? null };
          if (type === "incident.resolved") data.minutes = minutesBetween(i.at, i.resolvedAt);
          const summary = type === "incident.opened" ? `${i.label ?? "Network incident"}: ${clip(i.title, 160)}` : type === "incident.updated" ? `${clip(i.title, 120)}: ${clip(i.runbookStatus, 140) || "updated"}` : `${clip(i.title, 140)}: restored${data.minutes != null ? ` after ${data.minutes} min` : ""}`;
          publish(type, data, { subject: { kind: "incident", id: i.id, name: clip(i.title, 160) }, actor: { kind: "system", name: "Network twin" }, correlationId: data.missionId, summary });
        },
        "network incidents",
      ),
    );
  }
  return stops;
}

// ---------- Integration Hub › Webhooks & signals (server/signal-hub.js: "signal") ----------

const SIGNAL_WORDS = { acted: "the agents acted on it", planned: "planned: a person confirms", noted: "noted: nothing to do", failed: "not started", received: "received" };

function wireSignals({ signalHub }, ctx) {
  if (!signalHub) return [];
  const seen = new Seen(2_000);
  return [
    ctx.listen(
      signalHub,
      "signal",
      (s) => {
        if (!s?.id || !seen.add(s.id)) return;
        const data = { signalId: s.id, connector: s.connector ?? null, connectorName: s.connectorName ?? null, title: clip(s.title, 200) || null, status: s.status ?? null, kind: s.kind ?? null, agent: s.agent ?? null, missionId: s.missionId ?? null, record: s.record ?? null, by: s.by ?? null, test: Boolean(s.test) };
        publish("signal.received", data, { subject: { kind: "signal", id: s.id, name: data.title }, actor: { kind: "system", name: s.connectorName ?? s.connector ?? null }, correlationId: data.missionId, summary: `Signal from ${s.connectorName}: ${clip(s.title, 120)} · ${SIGNAL_WORDS[s.status] ?? s.status}${s.missionId ? ` (${s.missionId})` : ""}` });
      },
      "signals",
    ),
  ];
}

// ---------- knowledge sources (server/knowledge-sources.js: "change", so each source's status is compared) ----------

function wireKnowledge({ knowledgeSources }, ctx) {
  if (!knowledgeSources) return [];
  const last = new Map();
  const read = () => ctx.safe(() => knowledgeSources.view().sources, []);
  for (const s of read()) last.set(s.id, s.status);
  return [
    ctx.listen(
      knowledgeSources,
      "change",
      () => {
        for (const s of read()) {
          const before = last.get(s.id);
          last.set(s.id, s.status);
          if (before !== "indexing" || s.status === "indexing") continue;
          const subject = { kind: "knowledge-source", id: s.id, name: s.name ?? null };
          if (s.status === "ready") {
            publish("knowledge.source-indexed", { sourceId: s.id, name: s.name ?? null, kind: s.kind ?? null, audience: s.audience ?? null, passages: numberOr(s.passages) ?? 0, pages: Array.isArray(s.pages) ? s.pages.length : 0, chars: numberOr(s.chars) ?? 0, address: s.url ?? s.fileName ?? null, warnings: Array.isArray(s.warnings) ? s.warnings.length : 0 }, { subject, actor: { kind: "system", name: "Knowledge sources" }, summary: `“${s.name}” is ready: ${s.passages ?? 0} passages the AI agents can search` });
          } else if (s.status === "failed") {
            publish("knowledge.source-failed", { sourceId: s.id, name: s.name ?? null, kind: s.kind ?? null, audience: s.audience ?? null, error: snippet(s.error) || null }, { subject, actor: { kind: "system", name: "Knowledge sources" }, summary: `“${s.name}” could not be read: ${clip(s.error, 160)}` });
          }
        }
      },
      "knowledge",
    ),
  ];
}

// ---------- the Designer (server/designer.js: "scenario" with { type: "saved", scenario }, once it says which) ----------

function wireDesigner({ designer }, ctx) {
  if (!designer) return [];
  const seen = new Seen(5_000);
  return [
    ctx.listen(
      designer,
      "scenario",
      (change) => {
        const s = change?.scenario;
        if (!s?.id || (change.type ?? "saved") !== "saved" || !seen.add(`${s.id}:${s.version ?? s.updatedAt ?? ""}`)) return;
        publish("process.saved", { processId: s.id, name: s.name ?? null, version: numberOr(s.version), leadAgent: s.leadAgent ?? null, trigger: s.trigger?.type ?? null, steps: Array.isArray(s.steps) ? s.steps.length : 0 }, { subject: { kind: "process", id: s.id, name: s.name ?? null }, actor: change.by ? { kind: "person", name: change.by } : null, summary: `The process “${s.name}” was saved (version ${s.version ?? 1})` });
      },
      "designer",
    ),
  ];
}

// ---------- Access management (server/access.js: "change" with each audit entry; read from its audit trail) ----------

const ACCESS_AREA = { role: "roles", assignment: "assignments", approvers: "approvers", agent: "agent access" };
const AGENT_ACCESS = /permission|autonomy|limit|job rules|entra agent id/i;

function wireAccess({ access }, ctx, { accessDelayMs = 1_000 } = {}) {
  if (!access) return [];
  const seen = new Seen(5_000);
  const audit = () => ctx.safe(() => access.view().audit, []);
  for (const e of audit()) seen.add(e.id);
  let timer = null;
  // A burst of changes (a role and its assignments) is read once, a moment later, oldest first.
  const flush = () => {
    timer = null;
    const fresh = audit()
      .filter((e) => e?.id && !seen.has(e.id))
      .reverse();
    for (const e of fresh) {
      seen.add(e.id);
      const area = ACCESS_AREA[e.category];
      if (!area || (e.category === "agent" && !AGENT_ACCESS.test(e.action ?? ""))) continue;
      const system = e.actor?.kind === "system";
      publish("access.changed", { area, action: clip(e.action, 200) || null, target: clip(e.target, 160) || null, detail: snippet(e.detail) || null, auditId: e.id }, { subject: { kind: area, id: e.id, name: clip(e.target, 160) || null }, actor: { kind: system ? "system" : "person", name: e.actor?.name ?? null, id: e.actor?.upn ?? null }, summary: `${e.actor?.name ?? "Someone"}: ${clip(e.action, 140)}${e.target ? ` · ${clip(e.target, 100)}` : ""}` });
    }
  };
  const stop = ctx.listen(
    access,
    "change",
    () => {
      if (timer) return;
      timer = setTimeout(() => {
        try {
          flush();
        } catch (error) {
          ctx.warn("access", error);
        }
      }, accessDelayMs);
      timer.unref?.();
    },
    "access",
  );
  return [stop, () => clearTimeout(timer)];
}

// ---------- Microsoft Teams (server/teams.js: "message" when a person writes to the app) ----------

function wireTeams({ teams }, ctx) {
  if (!teams) return [];
  return [
    ctx.listen(
      teams,
      "message",
      (msg) => {
        if (!msg) return;
        const agentName = ctx.agentName(msg.agent);
        const data = { from: clip(msg.from, 120) || null, upn: msg.upn ?? null, text: snippet(msg.text) || null, agent: msg.agent ?? null, agentName, copilot: Boolean(msg.copilot) };
        publish("teams.message", data, { subject: { kind: "chat", id: msg.conversationId ?? null, name: data.from }, actor: { kind: "person", name: data.from, id: data.upn }, summary: `${data.from ?? "Someone"} wrote in ${data.copilot ? "Microsoft 365 Copilot" : "Microsoft Teams"}${agentName ? ` to ${agentName}` : ""}: “${snippet(msg.text, 120)}”` });
      },
      "teams",
    ),
  ];
}

// ---------- platform actions (server/platform-actions.js: actionLog "run") ----------

function wireActions({ actionLog }, ctx) {
  if (!actionLog) return [];
  const seen = new Seen(5_000);
  return [
    ctx.listen(
      actionLog,
      "run",
      (r) => {
        if (!r?.id || !seen.add(r.id)) return;
        const agentName = r.agent ? ctx.agentName(r.agent) : null;
        const title = r.title ?? r.action ?? null;
        const data = { runId: r.id, action: r.action ?? null, title, module: r.module ?? null, risk: r.risk ?? null, via: r.via ?? null, agent: r.agent ?? null, agentName, status: r.status ?? null, summary: snippet(r.summary) || null, missionId: r.missionId ?? null, jobId: r.jobId ?? null, step: r.step ?? null, practice: Boolean(r.practice), ms: numberOr(r.ms), by: r.actor?.name ?? null };
        const told = snippet(r.summary ?? r.status, 200);
        const actor = r.agent ? ctx.agent(r.agent, agentName) : r.actor ? { kind: "person", name: r.actor.name ?? null, id: r.actor.upn ?? null } : null;
        publish(r.ok ? "action.completed" : "action.failed", data, { subject: { kind: "action", id: r.action ?? null, name: title }, actor, correlationId: r.missionId ?? r.jobId ?? null, summary: title && !told.startsWith(title) ? `${title}: ${told}` : told });
      },
      "actions",
    ),
  ];
}

// ---------- wiring ----------

async function loadModules() {
  const load = (file, pick) =>
    import(file).then(pick, (error) => {
      console.warn(`[events] ${file} is not wired: ${error.message}`);
      return {};
    });
  const parts = await Promise.all([
    load("./workflows.js", (x) => ({ workflows: x.workflows })),
    load("./agent-access.js", (x) => ({ agentAccess: x.agentAccess })),
    load("./inbox.js", (x) => ({ inbox: x.inbox })),
    load("./sms.js", (x) => ({ sms: x.sms })),
    load("./whatsapp.js", (x) => ({ whatsapp: x.whatsapp })),
    load("./mailer.js", (x) => ({ mailer: x.mailer })),
    load("./crm.js", (x) => ({ crm: x.crm })),
    load("./human-loop.js", (x) => ({ humanLoop: x.humanLoop })),
    load("./system-health.js", (x) => ({ systemHealth: x.systemHealth })),
    load("./ai-control.js", (x) => ({ aiControl: x.aiControl })),
    load("./guardrails.js", (x) => ({ guardrails: x.guardrails })),
    load("./goals.js", (x) => ({ goals: x.goals })),
    load("./foresight.js", (x) => ({ foresight: x.foresight })),
    load("./decision-room.js", (x) => ({ decisionRoom: x.decisionRoom })),
    load("./qnbn.js", (x) => ({ qnbn: x.qnbn })),
    load("./order-intake.js", (x) => ({ orderIntake: x.orderIntake })),
    load("./network-alarms.js", (x) => ({ networkAlarms: x.networkAlarms })),
    load("./network-twin.js", (x) => ({ networkTwin: x.networkTwin })),
    load("./signal-hub.js", (x) => ({ signalHub: x.signalHub })),
    load("./knowledge-sources.js", (x) => ({ knowledgeSources: x.knowledgeSources })),
    load("./designer.js", (x) => ({ designer: x.designer })),
    load("./access.js", (x) => ({ access: x.access })),
    load("./teams.js", (x) => ({ teams: x.teams })),
    load("./platform-actions.js", (x) => ({ actionLog: x.actionLog })),
    load("./personas.js", (x) => ({ AGENTS: x.AGENTS })),
    load("./industry.js", (x) => ({ industry: x.industry })),
    load("./config.js", (x) => ({ config: x.config })),
  ]);
  return Object.assign({}, ...parts);
}

const WIRES = [wireMissions, wireApprovals, wireMessages, wireCalls, wireHumanLoop, wireMonitoring, wireAiControl, wireGuardrails, wireGoals, wireForesight, wireDecisions, wireOrders, wireNetwork, wireSignals, wireKnowledge, wireDesigner, wireAccess, wireTeams, wireActions];
let wired = null;

/**
 * Wires every module to the event bus, once (later calls return the same wiring): defines the types, loads the events
 * kept from before, subscribes to the modules (what they hold already is not published again) and publishes
 * platform.started. Options for the tests: `modules` (stand-ins for the real ones: only those given are wired), `load`
 * (read the kept events), `started` (publish platform.started), `pollPredictionsMs` and `accessDelayMs`.
 * Resolves with { started, stop() }.
 */
export function wirePlatformEvents(options = {}) {
  wired ??= wire(options).catch((error) => {
    wired = null;
    throw error;
  });
  return wired;
}

async function wire(options) {
  const { modules = null, load = true, started = true } = options;
  defineEventTypes();
  const m = modules ?? (await loadModules());
  if (load) await platformEvents.load();
  const ctx = context(m);
  const stops = [];
  for (const wireOne of WIRES) {
    try {
      stops.push(...wireOne(m, ctx, options));
    } catch (error) {
      console.error(`[events] ${wireOne.name} could not be wired: ${error.message}`);
    }
  }
  let startedEvent = null;
  if (started) {
    const pack = ctx.safe(() => m.industry?.active());
    const product = m.config?.hotel?.product ?? null;
    const host = m.config?.publicHost ?? "";
    const data = { edition: pack?.id ?? null, editionName: pack?.name ?? null, product, address: host ? `https://${host}` : null, eventTypes: platformEvents.catalog().length };
    startedEvent = publish("platform.started", data, { subject: { kind: "platform", id: data.edition, name: product }, actor: { kind: "system", name: product ?? "The platform" }, summary: `${product ?? "The platform"} started${pack?.name ? ` (${pack.name} edition)` : ""}: ${data.eventTypes} event types` });
  }
  console.log(`[events] the modules publish to the event bus: ${platformEvents.catalog().length} event types`);
  return {
    started: startedEvent,
    stop() {
      for (const stop of stops) stop();
      wired = null;
    },
  };
}
