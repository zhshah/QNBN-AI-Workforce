import { useEffect } from "react";
import { accessHeaders, reportDenied, sessionEnded } from "./components/access/accessStore.js";

async function request(path, options = {}) {
  const { headers, ...rest } = options;
  const response = await fetch(path, { ...rest, headers: { "Content-Type": "application/json", ...accessHeaders(), ...headers } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    // The session ended (sign-in is required and this browser is no longer signed in): back to the sign-in page.
    if (response.status === 401 && body.signedOut) sessionEnded();
    // Access management refused it: every console shows why, whichever page asked.
    if (response.status === 403 && body.denied) reportDenied(body);
    throw Object.assign(new Error(body.error ?? `Request failed (HTTP ${response.status})`), { status: response.status, errors: body.errors ?? null, denied: Boolean(body.denied), jobRule: body.jobRule ?? null, guardrail: body.guardrail ?? null, signIn: typeof body.signIn === "string" && body.signIn.startsWith("/.auth/") ? body.signIn : null });
  }
  return body;
}

/** The same request for a feature's own API module (JSON in and out, Access management's refusals reported). */
export const apiRequest = request;

/** A query string from the values that are set. */
const qs = (params = {}) => new URLSearchParams(Object.entries(params).filter(([, value]) => value !== undefined && value !== null && value !== "" && value !== false)).toString();

export const api = {
  config: () => request("/api/config"),
  // The agentic layer: guardrails, the Agent Mesh (A2A), the Decision Room, goals and learning.
  guardrails: () => request("/api/guardrails"),
  addGuardrail: (policy) => request("/api/guardrails", { method: "POST", body: JSON.stringify(policy) }),
  draftGuardrail: (text) => request("/api/guardrails/draft", { method: "POST", body: JSON.stringify({ text }) }),
  testGuardrail: (input) => request("/api/guardrails/test", { method: "POST", body: JSON.stringify(input) }),
  updateGuardrail: (id, change) => request(`/api/guardrails/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(change) }),
  deleteGuardrail: (id) => request(`/api/guardrails/${encodeURIComponent(id)}`, { method: "DELETE" }),
  haltAutonomy: (reason) => request("/api/guardrails/halt", { method: "POST", body: JSON.stringify({ reason }) }),
  resumeAutonomy: () => request("/api/guardrails/resume", { method: "POST" }),
  mesh: () => request("/api/mesh"),
  meshSend: (message) => request("/api/mesh/send", { method: "POST", body: JSON.stringify(message) }),
  meshRegister: (url, key) => request("/api/mesh/partners", { method: "POST", body: JSON.stringify({ url, key }) }),
  meshRemove: (id) => request(`/api/mesh/partners/${encodeURIComponent(id)}`, { method: "DELETE" }),
  decisions: () => request("/api/decisions"),
  decision: (id) => request(`/api/decisions/${encodeURIComponent(id)}`),
  convene: (topic, subject = null) => request("/api/decisions", { method: "POST", body: JSON.stringify({ topic, subject }) }),
  whatIf: (id, option, restoreHours) => request(`/api/decisions/${encodeURIComponent(id)}/whatif`, { method: "POST", body: JSON.stringify({ option, restoreHours }) }),
  decide: (id, option, note) => request(`/api/decisions/${encodeURIComponent(id)}/decide`, { method: "POST", body: JSON.stringify({ option, note }) }),
  goals: () => request("/api/goals"),
  addGoal: (goal) => request("/api/goals", { method: "POST", body: JSON.stringify(goal) }),
  updateGoal: (id, change) => request(`/api/goals/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(change) }),
  deleteGoal: (id) => request(`/api/goals/${encodeURIComponent(id)}`, { method: "DELETE" }),
  interventionAction: (id, action) => request(`/api/goals/interventions/${encodeURIComponent(id)}/${action}`, { method: "POST" }),
  learning: () => request("/api/learning"),
  teachLesson: (text) => request("/api/learning/lessons", { method: "POST", body: JSON.stringify({ text }) }),
  reviewLesson: (id, decision, text = null) => request(`/api/learning/lessons/${encodeURIComponent(id)}/review`, { method: "POST", body: JSON.stringify({ decision, text }) }),
  // Knowledge sources: websites, documents and notes the agents learn from (administrators manage them).
  knowledgeSources: () => request("/api/knowledge/sources"),
  knowledgeSource: (id) => request(`/api/knowledge/sources/${encodeURIComponent(id)}`),
  addKnowledgeSource: (source) => request("/api/knowledge/sources", { method: "POST", body: JSON.stringify(source) }),
  updateKnowledgeSource: (id, change) => request(`/api/knowledge/sources/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(change) }),
  refreshKnowledgeSource: (id) => request(`/api/knowledge/sources/${encodeURIComponent(id)}/refresh`, { method: "POST" }),
  removeKnowledgeSource: (id) => request(`/api/knowledge/sources/${encodeURIComponent(id)}`, { method: "DELETE" }),
  searchKnowledgeSources: (query) => request("/api/knowledge/search", { method: "POST", body: JSON.stringify({ query }) }),
  // Organisations' logos, read from their official websites (Admin › Organisation logos).
  brands: () => request("/api/brands"),
  refreshBrands: () => request("/api/brands/refresh", { method: "POST" }),
  updateBrand: (id, change) => request(`/api/brands/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(change) }),
  uploadBrandLogo: (id, content) => request(`/api/brands/${encodeURIComponent(id)}/logo`, { method: "POST", body: JSON.stringify({ content }) }),
  guests: () => request("/api/guests"),
  conversations: () => request("/api/conversations"),
  team: () => request("/api/team"),
  workflows: () => request("/api/workflows"),
  startMission: (mission) => request("/api/workflows", { method: "POST", body: JSON.stringify(mission) }),
  // Every call runs in the app; these start one (the console then follows it) or end one.
  calls: () => request("/api/calls"),
  callSettings: (change) => request("/api/calls/settings", { method: "POST", body: JSON.stringify(change) }),
  startCall: (call) => request("/api/calls", { method: "POST", body: JSON.stringify(call) }),
  startMissionCall: (workflowId, callId) => request(`/api/workflows/${workflowId}/calls/${callId}/start`, { method: "POST" }),
  rehearseScenario: (id) => request(`/api/scenarios/${encodeURIComponent(id)}/rehearse`, { method: "POST" }),
  workflowAction: (workflowId, action, comment) => request(`/api/workflows/${workflowId}/actions/${action}`, { method: "POST", body: JSON.stringify({ comment }) }),
  retryWorkflow: (id) => request(`/api/workflows/${id}/retry`, { method: "POST" }),
  cancelWorkflow: (id) => request(`/api/workflows/${id}/cancel`, { method: "POST" }),
  emails: () => request("/api/emails"),
  email: (id) => request(`/api/emails/${id}`),
  mailQuota: () => request("/api/mail/quota"),
  // The hotel mailbox's inbox: emails that arrived and what the agents did with each one.
  inbox: () => request("/api/inbox"),
  inboxMessage: (id) => request(`/api/inbox/${id}`),
  inboxCheck: () => request("/api/inbox/check", { method: "POST" }),
  inboxGuestTest: (test) => request("/api/inbox/guest-test", { method: "POST", body: JSON.stringify(test) }),
  whatsapp: () => request("/api/whatsapp"),
  whatsappSettings: (settings) => request("/api/whatsapp/settings", { method: "POST", body: JSON.stringify(settings) }),
  whatsappForwarding: () => request("/api/whatsapp/forwarding", { method: "POST" }),
  whatsappTemplateRequest: () => request("/api/whatsapp/template-request", { method: "POST" }),
  whatsappCheck: () => request("/api/whatsapp/check", { method: "POST" }),
  sendWhatsApp: (to, text) => request("/api/whatsapp/messages", { method: "POST", body: JSON.stringify({ to, text }) }),
  sms: () => request("/api/sms"),
  smsSettings: (settings) => request("/api/sms/settings", { method: "POST", body: JSON.stringify(settings) }),
  smsForwarding: () => request("/api/sms/forwarding", { method: "POST" }),
  sendSms: (message) => request("/api/sms/messages", { method: "POST", body: JSON.stringify(message) }),
  smsHandset: (guestId, text) => request("/api/sms/handset", { method: "POST", body: JSON.stringify({ guestId, text }) }),
  facility: () => request("/api/facility"),
  facilityBriefing: () => request("/api/facility/briefing", { method: "POST" }),
  facilityAct: (insightId) => request(`/api/facility/insights/${encodeURIComponent(insightId)}/act`, { method: "POST" }),
  hotel: () => request("/api/hotel"),
  scenarios: () => request("/api/scenarios"),
  runLibraryScenario: (id) => request(`/api/scenarios/${encodeURIComponent(id)}/run`, { method: "POST" }),
  clock: (change) => request("/api/clock", { method: "POST", body: JSON.stringify(change) }),
  designer: () => request("/api/designer"),
  designerReconnect: () => request("/api/designer/reconnect", { method: "POST" }),
  saveContact: (key, contact) => request(key ? `/api/designer/contacts/${key}` : "/api/designer/contacts", { method: key ? "PUT" : "POST", body: JSON.stringify(contact) }),
  resetContact: (key) => request(`/api/designer/contacts/${key}/reset`, { method: "POST" }),
  deleteContact: (key) => request(`/api/designer/contacts/${key}`, { method: "DELETE" }),
  saveAgent: (key, agent) => request(`/api/designer/agents/${key}`, { method: "PUT", body: JSON.stringify(agent) }),
  resetAgent: (key) => request(`/api/designer/agents/${key}/reset`, { method: "POST" }),
  // Agent Studio: new agents, AI drafts, a test chat and each agent's memory.
  createAgent: (agent) => request("/api/designer/agents", { method: "POST", body: JSON.stringify(agent) }),
  deleteAgent: (key) => request(`/api/designer/agents/${key}`, { method: "DELETE" }),
  draftAgent: (description) => request("/api/designer/agents/draft", { method: "POST", body: JSON.stringify({ description }) }),
  testAgent: (key, messages) => request(`/api/designer/agents/${key}/test`, { method: "POST", body: JSON.stringify({ messages }) }),
  tryAgent: (profile, messages) => request("/api/designer/agents/try", { method: "POST", body: JSON.stringify({ profile, messages }) }),
  startingAccess: (profile) => request("/api/designer/agents/access", { method: "POST", body: JSON.stringify(profile) }),
  draftScenario: (description) => request("/api/designer/scenarios/draft", { method: "POST", body: JSON.stringify({ description }) }),
  agentMemory: (key) => request(`/api/agents/${key}/memory`),
  addMemory: (key, text) => request(`/api/agents/${key}/memory`, { method: "POST", body: JSON.stringify({ text, pinned: true }) }),
  updateMemory: (key, id, patch) => request(`/api/agents/${key}/memory/${id}`, { method: "PATCH", body: JSON.stringify(patch) }),
  deleteMemory: (key, id) => request(`/api/agents/${key}/memory/${id}`, { method: "DELETE" }),
  // Industry Accelerator: the same platform re-targeted at another industry.
  industry: () => request("/api/industry"),
  industryEditions: () => request("/api/industry/editions"),
  // Step one of changing the industry (Global Administrator): allow it for `minutes`, or lock it.
  industryChange: (allowed, minutes = 30) => request("/api/industry/change", { method: "POST", body: JSON.stringify({ allowed, minutes }) }),
  industrySwitching: (enabled, confirm = "") => request("/api/industry/switching", { method: "POST", body: JSON.stringify({ enabled, confirm }) }),
  installIndustry: (id) => request(`/api/industry/${id}/install`, { method: "POST" }),
  industryChat: (id, messages) => request(`/api/industry/${id}/chat`, { method: "POST", body: JSON.stringify({ messages }) }),
  generateIndustry: (industry, description) => request("/api/industry/generate", { method: "POST", body: JSON.stringify({ industry, description }) }),
  industryGeneration: (jobId) => request(`/api/industry/generate/${encodeURIComponent(jobId)}`),
  // An edition built on the edition kit: its QNBN-style home page, operations board, records and acronyms.
  edition: () => request("/api/edition"),
  editionOverview: () => request("/api/edition/overview"),
  editionBoard: () => request("/api/edition/board"),
  editionPulse: () => request("/api/edition/pulse"),
  editionRecords: (tab, q = "") => request(`/api/edition/records/${encodeURIComponent(tab)}${q ? `?${qs({ q })}` : ""}`),
  editionRecord: (tab, id) => request(`/api/edition/records/${encodeURIComponent(tab)}/${encodeURIComponent(id)}`),
  // Live Operations in a kit edition: the active edition's map, or any edition's (the booth's tour), whole or moving part only.
  editionMap: (id = null, { live = false } = {}) => request(`${id ? `/api/edition/maps/${encodeURIComponent(id)}` : "/api/edition/map"}${live ? "?live=1" : ""}`),
  editionMaps: () => request("/api/edition/maps"),
  // The industry's 3D digital twin: assets, live alarms and sensors (`subject`: which ATM).
  editionTwin: (subject = null) => request(`/api/edition/twin${subject ? `?${qs({ subject })}` : ""}`),
  // The booth's QR code a visitor scans to ask for a demo (and how many asked today), while the demo tools are on.
  leadQr: () => request("/api/leads/qr"),
  deleteIndustry: (id) => request(`/api/industry/${id}`, { method: "DELETE" }),
  saveCustomer: (id, customer) => request(id ? `/api/designer/customers/${id}` : "/api/designer/customers", { method: id ? "PUT" : "POST", body: JSON.stringify(customer) }),
  resetCustomer: (id) => request(`/api/designer/customers/${id}/reset`, { method: "POST" }),
  deleteCustomer: (id) => request(`/api/designer/customers/${id}`, { method: "DELETE" }),
  // Every guest in the CRM (Dynamics 365, else the reservation ledger), by name; `page` continues a list.
  crmGuests: (params) => request(`/api/designer/customers/crm?${qs(params)}`),
  demoGuestFromCrm: (ref) => request("/api/designer/customers/from-crm", { method: "POST", body: JSON.stringify({ ref }) }),
  saveScenario: (id, scenario) => request(id ? `/api/designer/scenarios/${id}` : "/api/designer/scenarios", { method: id ? "PUT" : "POST", body: JSON.stringify(scenario) }),
  deleteScenario: (id) => request(`/api/designer/scenarios/${id}`, { method: "DELETE" }),
  runScenario: (id, guestId, recordId = null) => request(`/api/designer/scenarios/${id}/run`, { method: "POST", body: JSON.stringify({ guestId, recordId }) }),
  // The Designer's business data (Dynamics 365 lists, vendors and partners), ready-made processes and its AI studio.
  designerSources: () => request("/api/designer/data/sources"),
  designerQuery: ({ source, filters = [], sort = null, limit = 10, force = false }) => request(`/api/designer/data/query?${qs({ source, filters: filters.length ? JSON.stringify(filters) : null, sort: sort?.field, dir: sort?.field ? sort.dir : null, limit, force: force ? "1" : null })}`),
  designerValues: (source, field) => request(`/api/designer/data/values?${qs({ source, field })}`),
  designerVendors: (force = false) => request(`/api/designer/vendors${force ? "?force=1" : ""}`),
  vendorWorkOrders: (id) => request(`/api/designer/vendors/${encodeURIComponent(id)}/work-orders`),
  rankVendors: ({ category, service, area, strategy, security = false, allDay = false }) => request(`/api/designer/vendors/rank?${qs({ category, service, area, strategy, security: security ? "1" : null, allDay: allDay ? "1" : null })}`),
  designerTemplates: () => request("/api/designer/templates"),
  assistScenario: (scenario, instruction) => request("/api/designer/scenarios/assist", { method: "POST", body: JSON.stringify({ scenario, instruction }) }),
  reviewScenario: (scenario, ai = true) => request("/api/designer/scenarios/review", { method: "POST", body: JSON.stringify({ scenario, ai }) }),
  simulateScenario: (scenario, { recordId = null, guestId = null } = {}) => request("/api/designer/scenarios/simulate", { method: "POST", body: JSON.stringify({ scenario, recordId, guestId }) }),
  watchCheck: (id) => request(`/api/designer/scenarios/${id}/watch/check`, { method: "POST" }),
  watchReset: (id) => request(`/api/designer/scenarios/${id}/watch/reset`, { method: "POST" }),
  // Passport self check-in at the lobby avatar (Azure AI Document Intelligence).
  checkinArrivals: () => request("/api/checkin/arrivals"),
  checkinScan: (scan) => request("/api/checkin/scan", { method: "POST", body: JSON.stringify(scan) }),
  // Face check-in: the faces are compared on this device; only the measured match is sent, never a picture.
  checkinFace: (body) => request("/api/checkin/face", { method: "POST", body: JSON.stringify(body) }),
  checkinFaceReset: () => request("/api/checkin/face/reset", { method: "POST" }),
  // Microsoft Fabric: the Eventhouse the app streams to, and the history it reads back.
  fabric: () => request("/api/fabric"),
  fabricKpis: () => request("/api/fabric/kpis"),
  fabricAsset: (assetId) => request(`/api/fabric/assets/${encodeURIComponent(assetId)}`),
  // Hotel today's executive overview: the last 30 days from Fabric (KQL), the live estate, autonomy, fleet and value.
  fabricExecutive: () => request("/api/fabric/executive"),
  fabricNetwork: () => request("/api/fabric/network"),
  qnbnCrmLive: () => request("/api/qnbn/crm-live"),
  // A QNBN record by its QNBN ID, opened in Dynamics 365 (an address to open in a new tab: the server redirects).
  qnbnD365Open: (kind, id) => `/api/qnbn/d365/open/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`,
  // Ask {brand}: the AI assistant over every system the agents use (read-only), and which of them are connected here.
  assistant: () => request("/api/assistant"),
  // The Fabric tab: workspace, tables, the read-only KQL editor, live rows, the report catalogue and AI reports.
  fabricWorkspace: () => request("/api/fabric/workspace"),
  fabricTables: () => request("/api/fabric/tables"),
  fabricTable: (name) => request(`/api/fabric/tables/${encodeURIComponent(name)}`),
  fabricRealtime: () => request("/api/fabric/realtime"),
  fabricQuery: (kql) => request("/api/fabric/query", { method: "POST", body: JSON.stringify({ kql }) }),
  fabricReports: () => request("/api/fabric/reports"),
  fabricReport: (id, days, fresh) => request(`/api/fabric/reports/${encodeURIComponent(id)}?${qs({ days, fresh: fresh && 1 })}`),
  fabricSummary: (id, days, fresh) => request(`/api/fabric/reports/${encodeURIComponent(id)}/summary`, { method: "POST", body: JSON.stringify({ days, fresh: Boolean(fresh) }) }),
  fabricBuild: (request_) => request("/api/fabric/reports/ai", { method: "POST", body: JSON.stringify(request_) }),
  fabricSaved: () => request("/api/fabric/reports/saved"),
  fabricSave: (report) => request("/api/fabric/reports/saved", { method: "POST", body: JSON.stringify(report) }),
  fabricUpdateSaved: (id, change) => request(`/api/fabric/reports/saved/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(change) }),
  fabricDeleteSaved: (id) => request(`/api/fabric/reports/saved/${encodeURIComponent(id)}`, { method: "DELETE" }),
  estateLive: () => request("/api/estate/live"),
  autonomy: () => request("/api/autonomy"),
  autonomyAct: (signalId) => request(`/api/autonomy/signals/${encodeURIComponent(signalId)}/act`, { method: "POST" }),
  autonomyDecide: (decisionId, approve) => request(`/api/autonomy/decisions/${encodeURIComponent(decisionId)}/${approve ? "approve" : "decline"}`, { method: "POST" }),
  // The autopilot: the day's hotel signals, the missions the agents started on them and the switch.
  autopilot: () => request("/api/autopilot"),
  autopilotSettings: (change) => request("/api/autopilot/settings", { method: "POST", body: JSON.stringify(change) }),
  // Microsoft Teams: the bot's connection, who has the app, what goes to Teams, a test message and today's digest.
  teams: () => request("/api/teams"),
  teamsSettings: (change) => request("/api/teams/settings", { method: "PUT", body: JSON.stringify(change) }),
  teamsTest: () => request("/api/teams/test", { method: "POST" }),
  teamsDigest: () => request("/api/teams/digest", { method: "POST" }),
  // The approval simulator: an AI agent asks (a rate change above its limit), then Approve or Reject as the approver.
  teamsSimulator: () => request("/api/teams/simulator"),
  teamsSimulateRate: (ask) => request("/api/teams/simulator/rate-change", { method: "POST", body: JSON.stringify(ask) }),
  teamsSimulateDecide: (ref, verb, comment) => request("/api/teams/simulator/decide", { method: "POST", body: JSON.stringify({ ref, verb, comment }) }),
  // Integration Hub › Copilot & MCP (Microsoft 365 Copilot, Agent 365, other agents): the MCP server's tools, connector keys, the agent package and the test consoles.
  copilot: () => request("/api/copilot"),
  agent365Check: () => request("/api/agent365/identities/check", { method: "POST" }),
  copilotCreateKey: (input) => request("/api/copilot/keys", { method: "POST", body: JSON.stringify(input) }),
  copilotRevokeKey: (id) => request(`/api/copilot/keys/${encodeURIComponent(id)}`, { method: "DELETE" }),
  copilotTry: (tool, args, client) => request("/api/copilot/try", { method: "POST", body: JSON.stringify({ tool, arguments: args, client }) }),
  copilotTryA2a: (text, contextId) => request("/api/copilot/try-a2a", { method: "POST", body: JSON.stringify({ text, contextId }) }),
  // Human in the loop: what waits for a person, the escalation rules and channels, and acting on an item.
  humanLoop: () => request("/api/human-loop"),
  humanLoopSettings: (input) => request("/api/human-loop/settings", { method: "PUT", body: JSON.stringify(input) }),
  humanLoopRule: (kind, input) => request(`/api/human-loop/rules/${encodeURIComponent(kind)}`, { method: "PUT", body: JSON.stringify(input) }),
  humanLoopResetRule: (kind) => request(`/api/human-loop/rules/${encodeURIComponent(kind)}`, { method: "DELETE" }),
  humanLoopAct: (id, action, note = "") => request(`/api/human-loop/cases/${encodeURIComponent(id)}/${encodeURIComponent(action)}`, { method: "POST", body: JSON.stringify({ note }) }),
  humanLoopTest: () => request("/api/human-loop/test", { method: "POST" }),
  humanLoopPhone: (ref, phone) => request("/api/human-loop/people/phone", { method: "PUT", body: JSON.stringify({ ref, phone }) }),
  // Colleagues by name, account, job title or department: the app's directory, then Microsoft Graph for anyone newer.
  humanLoopFindPeople: (q) => request(`/api/human-loop/people/search?${qs({ q })}`),
  // Integration Hub › Webhooks & signals: the connectors, their signals, and a test signal from the console.
  signalHub: () => request("/api/signal-hub"),
  signalTest: (connector) => request(`/api/signal-hub/test/${encodeURIComponent(connector)}`, { method: "POST" }),
  // Agent operations: what each agent did (missions, calls, messages, decisions) and the value it created, filtered.
  agentOps: (params) => request(`/api/agent-ops?${qs(params)}`),
  fleet: () => request("/api/fleet"),
  value: () => request("/api/value"),
  // Microsoft Dynamics 365: connection, counts, the record links for guests, conversations and missions, recent events.
  dynamics: () => request("/api/dynamics"),
  // How the data flows: Dynamics 365 (system of record) ↔ the agents → Fabric, with today's counters and the Fabric link.
  dataflow: () => request("/api/dataflow"),
  // The hotel's reservation ledger: every booking apart from the featured guests.
  reservations: (params) => request(`/api/reservations?${qs(params)}`),
  reservation: (id) => request(`/api/reservations/${encodeURIComponent(id)}`),
  reservationStats: () => request("/api/reservations/stats"),
  // The CRM tab: Dynamics 365 (Dataverse) read live; `fresh` asks for answers newer than the server's 30-second cache.
  crmOverview: (fresh) => request(`/api/crm/overview?${qs({ fresh: fresh && 1 })}`),
  crmBookings: (params) => request(`/api/crm/bookings?${qs(params)}`),
  crmCustomer: (ref, fresh) => request(`/api/crm/customers/${encodeURIComponent(ref)}?${qs({ fresh: fresh && 1 })}`),
  // Copilot's brief on one customer's Dataverse records: summary, risk and the next best actions.
  crmInsight: (ref) => request(`/api/crm/customers/${encodeURIComponent(ref)}/insight`),
  crmCases: (params) => request(`/api/crm/cases?${qs(params)}`),
  crmPipeline: (params) => request(`/api/crm/pipeline?${qs(params)}`),
  crmKnowledge: (fresh) => request(`/api/crm/knowledge?${qs({ fresh: fresh && 1 })}`),
  crmActivities: (params) => request(`/api/crm/activities?${qs(params)}`),
  // Admin: the organisation's branding (names, logos, imagery, theme, terms, footer, agent pictures, home page).
  branding: () => request("/api/branding"),
  brandingAdmin: () => request("/api/admin/branding"),
  saveBranding: (branding) => request("/api/admin/branding", { method: "PUT", body: JSON.stringify(branding) }),
  agentGallery: () => request("/api/agents/gallery"),
  setAgentPicture: (key, photo) => request(`/api/admin/branding/agents/${encodeURIComponent(key)}`, { method: "PUT", body: JSON.stringify({ photo }) }),
  resetBranding: (keepHomePage) => request("/api/admin/branding/reset", { method: "POST", body: JSON.stringify({ keepHomePage }) }),
  importBranding: (kit) => request("/api/admin/branding/import", { method: "POST", body: JSON.stringify(kit) }),
  // The image itself is the body (PNG, JPEG or WebP; the server checks its bytes).
  uploadBrandAsset: (file) => request("/api/admin/branding/assets", { method: "POST", headers: { "Content-Type": file.type }, body: file }),
  // Admin › Dashboards: the home page's dashboards, their names and who sees each one.
  dashboards: () => request("/api/dashboards"),
  // Everything an administrator customizes (server/settings.js): read by any role, changed by a Global Administrator.
  settings: () => request("/api/settings"),
  saveSettings: (id, values) => request(`/api/admin/settings/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify({ values }) }),
  resetSettings: (id) => request(`/api/admin/settings/${encodeURIComponent(id)}`, { method: "DELETE" }),
  saveDashboards: (tabs) => request("/api/admin/dashboards", { method: "PUT", body: JSON.stringify({ tabs }) }),
  resetDashboards: () => request("/api/admin/dashboards", { method: "DELETE" }),
  // Admin › Platform: the demo tools (Global Administrator).
  platform: () => request("/api/platform"),
  savePlatform: (settings) => request("/api/admin/platform", { method: "PUT", body: JSON.stringify(settings) }),
  // Admin › Integrations: the Dynamics 365 and Microsoft Fabric connections, set up in the app.
  integrationSettings: () => request("/api/integrations/settings"),
  testIntegration: (kind, values) => request(`/api/integrations/settings/${kind}/test`, { method: "POST", body: JSON.stringify(values) }),
  saveIntegration: (kind, values) => request(`/api/integrations/settings/${kind}`, { method: "PUT", body: JSON.stringify(values) }),
  resetIntegration: (kind) => request(`/api/integrations/settings/${kind}`, { method: "DELETE" }),
  applyIntegrations: () => request("/api/integrations/settings/apply", { method: "POST" }),
  // Access management: people from Microsoft Entra ID, roles and assignments, the AI agents' permissions, the audit trail.
  access: () => request("/api/access"),
  accessPeople: () => request("/api/access/people"),
  accessPrincipal: (type, id) => request(`/api/access/principals/${type}/${encodeURIComponent(id)}`),
  // fresh: right after a Global Administrator granted Microsoft Graph, read with a token that carries the grant at once.
  syncDirectory: (fresh = false) => request("/api/access/directory/sync", { method: "POST", body: JSON.stringify({ fresh }) }),
  createRole: (role) => request("/api/access/roles", { method: "POST", body: JSON.stringify(role) }),
  updateRole: (id, role) => request(`/api/access/roles/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(role) }),
  deleteRole: (id) => request(`/api/access/roles/${encodeURIComponent(id)}`, { method: "DELETE" }),
  assignRole: (assignment) => request("/api/access/assignments", { method: "POST", body: JSON.stringify(assignment) }),
  removeAssignment: (id) => request(`/api/access/assignments/${encodeURIComponent(id)}`, { method: "DELETE" }),
  setAgentAccess: (key, change) => request(`/api/access/agents/${encodeURIComponent(key)}`, { method: "PUT", body: JSON.stringify(change) }),
  resetAgentAccess: (key, reason) => request(`/api/access/agents/${encodeURIComponent(key)}/reset`, { method: "POST", body: JSON.stringify({ reason }) }),
  decideAgentRequest: (id, approve, comment = null) => request(`/api/access/requests/${encodeURIComponent(id)}/${approve ? "approve" : "deny"}`, { method: "POST", ...(comment ? { body: JSON.stringify({ comment }) } : {}) }),
  // Designated approvers: who decides each kind of approval the AI agents ask for (rate changes, discounts, purchases…).
  approvers: () => request("/api/approvers"),
  saveApprovers: (types) => request("/api/approvers", { method: "PUT", body: JSON.stringify({ types }) }),
  // Room rates: tonight's rate per room type, the changes the agents made (who asked, who approved) and those waiting.
  rates: () => request("/api/rates"),
  // The AI workforce: agents and people working together (the operating model), each agent's 360 view, the job rules
  // that decide who may give it work, and assigning it a job (started as a live mission once the rules allow it).
  workforce: () => request("/api/workforce"),
  agent360: (key) => request(`/api/agents/${encodeURIComponent(key)}/360`),
  memoryPreview: (key, params) => request(`/api/agents/${encodeURIComponent(key)}/memory/preview?${qs(params)}`),
  setJobRules: (key, rules) => request(`/api/agents/${encodeURIComponent(key)}/jobs/rules`, { method: "PUT", body: JSON.stringify(rules) }),
  resetJobRules: (key, reason) => request(`/api/agents/${encodeURIComponent(key)}/jobs/rules/reset`, { method: "POST", body: JSON.stringify({ reason }) }),
  assignJob: (key, job) => request(`/api/agents/${encodeURIComponent(key)}/jobs`, { method: "POST", body: JSON.stringify(job) }),
  // Monitoring alarms: an edition's runbooks (Telecommunications) start on an alarm; the console can stand in for the NMS.
  alarms: () => request("/api/alarms"),
  raiseAlarm: (alarm) => request("/api/alarms", { method: "POST", body: JSON.stringify(alarm) }),
  // The AI Orchestrator: conversations, what can be @mentioned, and confirming, cancelling or saving a plan.
  orchestrator: () => request("/api/orchestrator"),
  orchestratorMentions: () => request("/api/orchestrator/mentions"),
  orchestratorBriefing: () => request("/api/orchestrator/briefing"),
  orchestratorThread: (id) => request(`/api/orchestrator/threads/${encodeURIComponent(id)}`),
  orchestratorNew: () => request("/api/orchestrator/threads", { method: "POST", body: "{}" }),
  orchestratorDelete: (id) => request(`/api/orchestrator/threads/${encodeURIComponent(id)}`, { method: "DELETE" }),
  orchestratorConfirm: (id, version) => request(`/api/orchestrator/threads/${encodeURIComponent(id)}/confirm`, { method: "POST", body: JSON.stringify({ version }) }),
  orchestratorCancel: (id) => request(`/api/orchestrator/threads/${encodeURIComponent(id)}/cancel`, { method: "POST" }),
  orchestratorSave: (id) => request(`/api/orchestrator/threads/${encodeURIComponent(id)}/save`, { method: "POST" }),
  // The network twin (Telecommunications): QNBN's fibre on Azure Maps, faults simulated and analysed by the AI.
  network: () => request("/api/network"),
  networkKpis: () => request("/api/network/kpis"),
  networkBasemap: () => request("/api/network/basemap"),
  networkEntity: (id) => request(`/api/network/entities/${encodeURIComponent(id)}`),
  networkSimulate: (fault) => request("/api/network/simulate", { method: "POST", body: JSON.stringify(fault) }),
  networkRestore: (target) => request("/api/network/restore", { method: "POST", body: JSON.stringify({ target }) }),
  networkReset: () => request("/api/network/reset", { method: "POST" }),
  networkAnalyze: (id) => request("/api/network/analyze", { method: "POST", body: JSON.stringify({ id }) }),
  // The Showcase (the demo booth): stories by who starts them, run live in one click, followed until done.
  booth: () => request("/api/booth"),
  boothRun: (storyId) => request(`/api/booth/stories/${encodeURIComponent(storyId)}/run`, { method: "POST" }),
  boothReset: () => request("/api/booth/reset", { method: "POST" }),
  // The 3D Digital Twin of the business (Telecommunications): West Bay core exchange and its district, live and ahead.
  btwin: () => request("/api/btwin"),
  btwinTimeline: () => request("/api/btwin/timeline"),
  btwinScenarios: () => request("/api/btwin/scenarios"),
  btwinEntity: (id) => request(`/api/btwin/entities/${encodeURIComponent(id)}`),
  btwinWhatIf: (scenario, target = null) => request("/api/btwin/whatif", { method: "POST", body: JSON.stringify({ scenario, target }) }),
  btwinRun: (sessionId, option) => request(`/api/btwin/whatif/${encodeURIComponent(sessionId)}/run`, { method: "POST", body: JSON.stringify({ option }) }),
  btwinRestore: () => request("/api/btwin/restore", { method: "POST" }),
  // Foresight: predictions, forecasts, anomalies, client health and the models' scorecard.
  foresight: () => request("/api/foresight"),
  foresightPredictions: () => request("/api/foresight/predictions"),
  foresightAct: (id) => request(`/api/foresight/predictions/${encodeURIComponent(id)}/act`, { method: "POST" }),
  foresightAutopilot: (settings) => request("/api/foresight/autopilot", { method: "POST", body: JSON.stringify(settings) }),
  // Integration Hub: every connected system live; the TM Forum Open APIs (try a call, send a test event to a listener).
  integrations: () => request("/api/integrations"),
  integrationsTry: (call) => request("/api/integrations/tmf/try", { method: "POST", body: JSON.stringify(call) }),
  integrationsTestListener: (id) => request(`/api/integrations/tmf/listeners/${encodeURIComponent(id)}/test`, { method: "POST" }),
  // QNBN's business records (Telecommunications): clients, fibre services, orders, trouble tickets, SLA and revenue.
  qnbnOverview: () => request("/api/qnbn/overview"),
  qnbnClients: (params) => request(`/api/qnbn/clients?${qs(params)}`),
  qnbnClient: (id) => request(`/api/qnbn/clients/${encodeURIComponent(id)}`),
  qnbnServices: (params) => request(`/api/qnbn/services?${qs(params)}`),
  qnbnService: (id) => request(`/api/qnbn/services/${encodeURIComponent(id)}`),
  qnbnOrders: (params) => request(`/api/qnbn/orders?${qs(params)}`),
  qnbnOrder: (id) => request(`/api/qnbn/orders/${encodeURIComponent(id)}`),
  qnbnOrderCreate: (order) => request("/api/qnbn/orders", { method: "POST", body: JSON.stringify(order) }),
  qnbnOrderAdvance: (id, stage = null) => request(`/api/qnbn/orders/${encodeURIComponent(id)}/advance`, { method: "POST", body: JSON.stringify({ stage }) }),
  qnbnTickets: (params) => request(`/api/qnbn/tickets?${qs(params)}`),
  qnbnTicket: (id) => request(`/api/qnbn/tickets/${encodeURIComponent(id)}`),
  qnbnTicketOpen: (ticket) => request("/api/qnbn/tickets", { method: "POST", body: JSON.stringify(ticket) }),
  qnbnTicketResolve: (id, resolution = null) => request(`/api/qnbn/tickets/${encodeURIComponent(id)}/resolve`, { method: "POST", body: JSON.stringify({ resolution }) }),
  qnbnIncidents: () => request("/api/qnbn/incidents"),
  qnbnPermits: (state = "") => request(`/api/qnbn/permits?${qs({ state })}`),
  qnbnRevenue: (params) => request(`/api/qnbn/revenue?${qs(params)}`),
  qnbnQos: (days) => request(`/api/qnbn/qos?${qs({ days })}`),
  qnbnQuote: (body) => request("/api/qnbn/quote", { method: "POST", body: JSON.stringify(body) }),
  qnbnFeasibility: (body) => request("/api/qnbn/feasibility", { method: "POST", body: JSON.stringify(body) }),
  qnbnSync: () => request("/api/qnbn/sync"),
  // QNBN's spare parts (kept live in Dynamics 365: Spare Parts, Stock Levels, Stock Movements, Parts Stores).
  qnbnInventory: (params = {}) => request(`/api/qnbn/inventory?${qs(params)}`),
  qnbnInventoryItem: (sku) => request(`/api/qnbn/inventory/${encodeURIComponent(sku)}`),
  qnbnInventoryAct: (action, body) => request(`/api/qnbn/inventory/${action}`, { method: "POST", body: JSON.stringify(body) }),
  // QNBN's client service and commercial records: complaints, billing, agreements, planned works, access, reviews, claims.
  qnbnComplaints: (params) => request(`/api/qnbn/complaints?${qs(params)}`),
  qnbnComplaintStats: (days = 90) => request(`/api/qnbn/complaints/stats?${qs({ days })}`),
  qnbnComplaint: (id) => request(`/api/qnbn/complaints/${encodeURIComponent(id)}`),
  qnbnComplaintOpen: (body) => request("/api/qnbn/complaints", { method: "POST", body: JSON.stringify(body) }),
  qnbnComplaintStep: (id, step, body = {}) => request(`/api/qnbn/complaints/${encodeURIComponent(id)}/${encodeURIComponent(step)}`, { method: "POST", body: JSON.stringify(body) }),
  qnbnBilling: (client = "") => request(`/api/qnbn/billing?${qs({ client })}`),
  qnbnInvoices: (params) => request(`/api/qnbn/invoices?${qs(params)}`),
  qnbnInvoice: (id) => request(`/api/qnbn/invoices/${encodeURIComponent(id)}`),
  qnbnInvoiceDispute: (id, body) => request(`/api/qnbn/invoices/${encodeURIComponent(id)}/dispute`, { method: "POST", body: JSON.stringify(body) }),
  qnbnDisputes: (params) => request(`/api/qnbn/disputes?${qs(params)}`),
  qnbnDispute: (id) => request(`/api/qnbn/disputes/${encodeURIComponent(id)}`),
  qnbnDisputeStep: (id, step, body = {}) => request(`/api/qnbn/disputes/${encodeURIComponent(id)}/${encodeURIComponent(step)}`, { method: "POST", body: JSON.stringify(body) }),
  qnbnAgreements: (params) => request(`/api/qnbn/agreements?${qs(params)}`),
  qnbnAgreement: (id) => request(`/api/qnbn/agreements/${encodeURIComponent(id)}`),
  qnbnWorks: (params) => request(`/api/qnbn/works?${qs(params)}`),
  qnbnWork: (id) => request(`/api/qnbn/works/${encodeURIComponent(id)}`),
  qnbnWorkReschedule: (id, body) => request(`/api/qnbn/works/${encodeURIComponent(id)}/reschedule`, { method: "POST", body: JSON.stringify(body) }),
  qnbnAccess: (params) => request(`/api/qnbn/access?${qs(params)}`),
  qnbnAccessRequest: (id) => request(`/api/qnbn/access/${encodeURIComponent(id)}`),
  qnbnAccessDecide: (id, body) => request(`/api/qnbn/access/${encodeURIComponent(id)}/decide`, { method: "POST", body: JSON.stringify(body) }),
  qnbnReviews: (params) => request(`/api/qnbn/reviews?${qs(params)}`),
  qnbnReview: (id) => request(`/api/qnbn/reviews/${encodeURIComponent(id)}`),
  qnbnClaims: (params) => request(`/api/qnbn/claims?${qs(params)}`),
  qnbnClaim: (id) => request(`/api/qnbn/claims/${encodeURIComponent(id)}`),
  // A short-lived Microsoft Entra token for Azure Maps (keyless), issued by the app's managed identity.
  mapsToken: () => request("/api/maps/token"),
};

/** One turn with the AI Orchestrator, streamed: the tool steps, the brief and the plan as they happen, then the thread. */
export function orchestratorSay(id, text, { signal, onEvent } = {}) {
  return streamed(`/api/orchestrator/threads/${encodeURIComponent(id)}/messages?stream=1`, { text }, { signal, onEvent, failed: "The AI Orchestrator could not answer", missing: "The answer did not arrive: try again" });
}

/**
 * One question to the assistant, streamed: `onEvent` receives each phase and each source as it is read (one JSON object
 * per line), and the answer with its citations is returned. `signal` cancels it (the server stops too).
 */
export async function assistantChat(body, { signal, onEvent } = {}) {
  return streamed("/api/assistant/chat?stream=1", body, { signal, onEvent, failed: "The assistant could not answer", missing: "The answer did not arrive: ask again" });
}

/** Switches the industry edition, streamed: `onEvent` receives each part as the server finishes it; returns the summary. `confirm`: the edition's name, typed. */
export function applyIndustryStream(id, { confirm = "", signal, onEvent } = {}) {
  return streamed("/api/industry/apply?stream=1", { id, confirm }, { signal, onEvent, failed: "The switch could not finish", missing: "The switch did not finish: check the industry studio" });
}

/** A POST whose answer comes as one JSON object per line: events, then { type: "result" } or { type: "error" }. */
async function streamed(path, body, { signal, onEvent, failed, missing }) {
  const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", ...accessHeaders() }, body: JSON.stringify(body), signal });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    if (response.status === 403 && error.denied) reportDenied(error);
    throw Object.assign(new Error(error.error ?? `Request failed (HTTP ${response.status})`), { status: response.status });
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value ?? new Uint8Array(), { stream: !done });
    let end;
    while ((end = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, end).trim();
      buffer = buffer.slice(end + 1);
      if (!line) continue;
      let event;
      try {
        event = JSON.parse(line);
      } catch {
        continue;
      }
      if (event.type === "result") return event.result;
      if (event.type === "error") throw Object.assign(new Error(event.error ?? failed), { status: event.status });
      onEvent?.(event);
    }
    if (done) break;
  }
  throw new Error(missing);
}

// Live push from the server (guests, conversations, workflows, emails, WhatsApp, SMS, dashboard, designer, calls); reconnects with backoff so a server restart heals itself.
// Every event is also published on `liveBus` (by its type), for pages that follow their own events (useLive).
export const liveBus = new EventTarget();

/** Calls `handler(event)` for each live event of `type` while the component is mounted. */
export function useLive(type, handler) {
  useEffect(() => {
    const listener = (e) => handler(e.detail);
    liveBus.addEventListener(type, listener);
    return () => liveBus.removeEventListener(type, listener);
  }, [type, handler]);
}

export function useLiveEvents({ onGuest, onConversation, onWorkflow, onEmail, onInbox, onWhatsApp, onWhatsAppStatus, onSms, onSmsStatus, onFacility, onHotel, onDesigner, onCalls, onDynamics, onAutopilot, onBranding, onAccess, onTeams, onAlarm, onResync, onConnection }) {
  useEffect(() => {
    let socket;
    let retry;
    let delay = 1000;
    let stopped = false;
    const connect = () => {
      socket = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws/events`);
      socket.onopen = () => {
        delay = 1000;
        onConnection(true);
        onResync();
        // Pages that keep their own copy of something read it again after a reconnect (a restart may have changed it).
        liveBus.dispatchEvent(new CustomEvent("resync", { detail: { type: "resync" } }));
      };
      socket.onmessage = ({ data }) => {
        let event;
        try {
          event = JSON.parse(data);
        } catch {
          return;
        }
        if (event.type === "guest.updated") onGuest(event.guest);
        if (event.type === "conversation.updated") onConversation(event.conversation);
        if (event.type === "workflow.updated") onWorkflow(event.workflow);
        if (event.type === "email.updated") onEmail(event.email, event.quota);
        if (event.type === "email.transport") onEmail(null, event.quota);
        if (event.type === "inbox.updated") onInbox?.(event.message, null);
        if (event.type === "inbox.status") onInbox?.(null, event.status);
        if (event.type === "whatsapp.updated") onWhatsApp(event.message);
        if (event.type === "whatsapp.status") onWhatsAppStatus();
        if (event.type === "sms.updated") onSms(event.message);
        if (event.type === "sms.status") onSmsStatus();
        if (event.type === "facility.tick") onFacility?.(event.facility);
        if (event.type === "hotel.updated") onHotel(event.hotel);
        if (event.type === "designer.updated") onDesigner();
        if (event.type === "calls.updated") onCalls(event.calls);
        if (event.type === "dynamics.updated") onDynamics?.();
        if (event.type === "autopilot.updated") onAutopilot?.(event.autopilot);
        if (event.type === "branding.updated") onBranding?.(event.branding);
        if (event.type === "access.updated") onAccess?.();
        // The pages and tabs an administrator shows come with each person's access (/api/access/me).
        if (event.type === "settings.updated" && event.id === "navigation") onAccess?.();
        if (event.type === "teams.updated") onTeams?.();
        if (event.type === "alarm.raised") onAlarm?.(event.alarm);
        if (event.type === "guests.reset") onResync();
        liveBus.dispatchEvent(new CustomEvent(event.type, { detail: event }));
      };
      socket.onclose = () => {
        if (stopped) return;
        onConnection(false);
        retry = setTimeout(connect, delay);
        delay = Math.min(delay * 2, 15_000);
      };
    };
    connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      socket?.close();
    };
  }, [onGuest, onConversation, onWorkflow, onEmail, onInbox, onWhatsApp, onWhatsAppStatus, onSms, onSmsStatus, onFacility, onHotel, onDesigner, onCalls, onDynamics, onAutopilot, onBranding, onAccess, onTeams, onAlarm, onResync, onConnection]);
}
