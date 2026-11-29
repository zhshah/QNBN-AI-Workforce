import "./rebrand-data.js";
import http from "node:http";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import express from "express";
import qrcode from "qrcode-generator";
import { WebSocket, WebSocketServer } from "ws";
import { telemetry } from "./telemetry.js";
import { config, showcaseOf } from "./config.js";
import { credential, getToken, signInExpired } from "./azure.js";
import { aiRequestContext } from "./ai-control.js";
import { aiUsage } from "./ai-usage.js";
import { crm, fullName, hotelToday, RECORDINGS_DIR } from "./crm.js";
import { representative } from "./service-desk.js";
import { showcaseRun } from "./qnbn-showcase.js";
import { booth } from "./booth.js";
import { valueProposition } from "./value-proposition.js";
import { documentCount, embeddingsCurrent, hotelKnowledgeCurrent, indexGuests, indexHotelKnowledge, rebuildIndex, removeGuestDocuments } from "./knowledge.js";
import { appRestart } from "./platform-restart.js";
import { recordsIndex } from "./records-index.js";
import { knowledgeSources } from "./knowledge-sources.js";
import { emailDesk } from "./email-desk.js";
import { brands } from "./brands.js";
import { PURPOSES } from "./agent.js";
import { ROOM_TYPES } from "./seed-data.js";
import { VoiceAgentCall } from "./voice-agent.js";
import { PLAYBOOKS, VENDOR, workflows } from "./workflows.js";
import { mailer } from "./mailer.js";
import { inbox } from "./inbox.js";
import { peopleWith, toE164, whatsapp } from "./whatsapp.js";
import { a2aDesk, emailConcierge, smsConcierge, whatsappConcierge } from "./whatsapp-agent.js";
import { sms } from "./sms.js";
import { facility } from "./facility.js";
import { AGENTS, CONTACTS, teamView } from "./personas.js";
import { BUILT_IN_CONTACTS, BUILT_IN_INFO, checkScenario, designer, EACH_CHANNELS, WATCH_EVERY } from "./designer.js";
import { ISSUE_TYPES } from "./playbooks/maintenance.js";
import { shiftDefaults } from "./playbooks/staffCover.js";
import { hhmm, hotelClock, parseTime, realMinutes } from "./clock.js";
import { hotelSnapshot, hotelWatch, pendingRateChanges } from "./hotel.js";
import { waitlist } from "./inventory.js";
import { reservations, SORTS as RESERVATION_SORTS, STATUSES as RESERVATION_STATUSES } from "./reservations.js";
import { CHANNELS as BOOKING_CHANNELS } from "./guestbooking.js";
import { inbound } from "./inbound.js";
import { verifyAcsToken, warmAcsKeys } from "./acs-auth.js";
import { connectLegMedia, legEvents } from "./acs-leg.js";
import { callGuest, rehearseScenario, startDialer, startMissionCall, withDialerHeld } from "./call-sessions.js";
import { callSettings } from "./call-settings.js";
import { liveCalls } from "./live-calls.js";
import { runMission, scenarioView } from "./scenarios.js";
import { STAFF_MINUTES, valueModel } from "./mission-value.js";
import { fabric, fabricLinks } from "./fabric.js";
import { startFabricFeed } from "./fabric-feed.js";
import { fabricInsights } from "./fabric-insights.js";
import { dynamics } from "./dynamics.js";
import { dataflow } from "./dataflow.js";
import { crmActivities, crmBookings, crmCases, crmCustomer, crmKnowledge, crmOverview, crmPipeline } from "./crm-view.js";
import { customerDirectory, makeDemoGuest } from "./customer-directory.js";
import { checkins, MAX_IMAGE_BYTES } from "./checkin.js";
import { estate } from "./estate.js";
import { cloudHealth, NODE_RESOURCES, RESOURCE_KEYS } from "./cloud-health.js";
import { fleet } from "./fleet.js";
import { autonomy } from "./autonomy.js";
import { autopilot } from "./autopilot.js";
import { agentHistory, agentOps } from "./agent-ops.js";
import { valueLedger } from "./value.js";
import { executiveHistory } from "./executive.js";
import { networkHistory } from "./executive-network.js";
import { networkCrm } from "./network-crm.js";
import { agentMemory } from "./agent-memory.js";
import { industry } from "./industry.js";
import { board as editionBoard, modelOf, overview as editionOverview, pulse as editionPulse, record as editionRecord, records as editionRecords, recordTabs } from "./edition-kit.js";
import { hasMap, mapEditions, mapOf } from "./edition-map.js";
import { hasTwin, incidentsOf, twinOf } from "./edition-twin.js";
import { INTERESTS as LEAD_INTERESTS, leads } from "./leads.js";
import { leadPage } from "./lead-page.js";
import { networkAlarms } from "./network-alarms.js";
import { businessTwin } from "./business-twin.js";
import { foresight } from "./foresight.js";
import { integrationHub } from "./integration-hub.js";
import { tmf } from "./tmf.js";
import { networkTwin } from "./network-twin.js";
import { basemap } from "./visuals-network.js";
import { qnbn } from "./qnbn.js";
import { qnbnInventory } from "./qnbn-inventory.js";
import { mountNoc } from "./noc/registry.js";
import { allClaims } from "./noc/claims.js";
import { D365_KINDS, qnbnDynamics } from "./qnbn-dynamics.js";
import { dynamicsHealth, offline } from "./d365-health.js";
import { guardrailError, guardrails } from "./guardrails.js";
import { agentMesh } from "./agent-mesh.js";
import { decisionRoom } from "./decision-room.js";
import { goals } from "./goals.js";
import { humanLoop } from "./human-loop.js";
import { learning } from "./learning.js";
import { OPERATIONS as AGENT_OPERATIONS } from "./agent-access.js";
import { startTelecomFeed, telecomStreaming } from "./fabric-telecom-feed.js";
import { mentionables, orchestrator } from "./orchestrator.js";
import { ASSET_DIR, ASSET_FILE, branding, brandingChanges, faceGallery, MAX_ASSET_BYTES, PRESETS } from "./branding.js";
import { MISSION_LABELS } from "./vocabulary.js";
import { draftAgent, draftHire, testAgent, tryAgent } from "./studio.js";
import { assistScenario, draftProcess, reviewScenario, simulateScenario } from "./designer-ai.js";
import { designerData, OPERATOR_TEXT, sourcesFor } from "./designer-data.js";
import { designerWatch } from "./designer-watch.js";
import { templatesFor } from "./designer-templates.js";
import designerV6Routes from "./designer-v6-routes.js";
import { vendorDirectory } from "./vendor-directory.js";
import { governanceView, signedInSummary, signedInUser } from "./governance.js";
import { infobip } from "./infobip.js";
import { channelIdentity, ownerOfPhone } from "./channel-identity.js";
import { analytics as fabricAnalytics, ask as askFabric, businessCase, customerInsight } from "./insights.js";
import { realtime as fabricRealtime, runQuery as runFabricQuery, tableDetail as fabricTableDetail, tables as fabricTables, workspace as fabricWorkspace } from "./fabric-explorer.js";
import { catalogue as reportCatalogue, runReport } from "./fabric-reports.js";
import { buildReport as buildFabricReport, deleteSaved as deleteSavedReport, listSaved as listSavedReports, runSaved as runSavedReport, saveReport as saveFabricReport, summarizeReport, summarizeSaved as summarizeSavedReport, updateSaved as updateSavedReport } from "./fabric-ai.js";
import { assistantInput, assistantStatus, chat as assistantChat } from "./assistant.js";
import { directory, GUID } from "./directory.js";
import { access, authorize, authorizeRead, checkRole, ruleFor } from "./access.js";
import { dashboards, dashboardChanges } from "./dashboards.js";
import { people } from "./entra-people.js";
import { DEMO_ROUTES, platformSettings } from "./platform-settings.js";
import { integrationSettings } from "./integration-settings.js";
import { gateOn, nextPath, signedIn, signInGate, signInUrl } from "./sign-in-gate.js";
import { signInPage } from "./sign-in-page.js";
import { wirePlatformEvents } from "./platform-events-wiring.js";
import { platformEvents } from "./platform-events.js";
import { auditLog } from "./audit-log.js";
import { auditPlatformEvents, auditRequests, recordSignIn, recordSignOut } from "./audit-capture.js";
import { designerSchedule } from "./designer-schedule.js";
import { designerEvents } from "./designer-events.js";
// The platform action catalog (server/actions/*.js): what agents, processes, the Orchestrator, Ask and Copilot can do.
import "./actions/index.js";
import { createApp, createRouter } from "./routing.js";
import { settings } from "./settings.js";
import { applyAgentProfiles, resetAgentProfile, saveAgentProfile } from "./agent-profiles.js";
import { passportCheckIn, staffMode } from "./live-studio.js";
import { agentAccess, AUTONOMY_LEVELS, limitText, MODE_LABEL, OPERATION, startingAccess } from "./agent-access.js";
import { agentIdentity } from "./agent-identity.js";
import { agentJobs } from "./agent-jobs.js";
import { agent360, memoryPreview, workforceView } from "./workforce.js";
import { ASSET_DIR as TEAMS_ASSETS, teams } from "./teams.js";
import { copilot, KEY_ID as CONNECTOR_KEY_ID } from "./copilot.js";
import { signalHub } from "./signal-hub.js";
import { crestPng } from "./agent-crest.js";
import { assignJob, decideAgentRequest, decideAutonomy, decideMission } from "./person-actions.js";
import { rates } from "./rates.js";
import { approvers } from "./approvers.js";

// The console's own address, and the one outside services and people use (Front Door's): a party's page is opened, and
// its form posted, from there.
const ALLOWED_HOSTS = new Set(["localhost", "127.0.0.1", config.publicHost, config.callbackHost].filter(Boolean));
const ALLOWED_ORIGINS = new Set([`http://localhost:${config.port}`, `http://127.0.0.1:${config.port}`, config.publicHost && `https://${config.publicHost}`, config.callbackHost && `https://${config.callbackHost}`].filter(Boolean));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_RECORDING_BYTES = 50 * 1024 * 1024;
// Conditional access ends Azure CLI sign-ins after a day: say so instead of a generic error. AI refused by a policy
// (Admin › AI control center: switched off, paused, a cap or the budget): say which.
const startError = (what, error) =>
  error?.aiBlocked ? `${what}: ${error.message}` : signInExpired(error) ? `${what}: the server's Azure sign-in has expired (on a laptop, run az login), then press Retry.` : `${what}. See the server log.`;

const app = createApp();

// The audit log (server/audit-log.js): every request runs in an audit context, and what it changed, was refused or
// broke is recorded once it is answered (server/audit-capture.js).
app.use(auditRequests({ resolveIdentity: (req) => access.identity(req), ruleFor }));
// Tokens can place billable PSTN calls, so reject requests not addressed to this app (DNS rebinding).
app.use((req, res, next) => {
  if (ALLOWED_HOSTS.has(req.hostname)) return next();
  res.locals.auditDenied = { reason: "host", action: `${req.method} ${req.path} for ${String(req.hostname ?? "").slice(0, 80)}` };
  res.status(403).end();
});
// The console may be open without sign-in (a demo link shared with colleagues): search engines never list it.
app.use((_req, res, next) => (res.set("X-Robots-Tag", "noindex, nofollow, noarchive"), next()));
app.get("/robots.txt", (_req, res) => res.type("text/plain").set("Cache-Control", "public, max-age=86400").send("User-agent: *\nDisallow: /\n"));
// With sign-in required, nothing but the sign-in page and the routes other services call is reached without signing in
// (Container Apps authentication lets requests through and the app decides: server/sign-in-gate.js).
app.use(signInGate);
// Call Automation events for this app's calls come from ACS, not a browser (no Origin, no user sign-in): ACS signs them.
app.post("/api/acs/callbacks", express.json({ limit: "256kb" }), async (req, res) => {
  if (!config.hosted || !(await verifyAcsToken(req.headers.authorization, config.acs.immutableId))) return res.status(401).end();
  telemetry.count("acs-calls");
  legEvents(String(req.query.leg ?? ""), req.body);
  res.status(200).end();
});
// Infobip's WhatsApp webhooks (incoming messages and delivery reports) carry no Origin or sign-in: the token proves them
// (checked before the body is read).
app.post(
  "/api/whatsapp/infobip",
  (req, res, next) => (infobip.verifies(req.query.token) ? next() : res.status(401).end()),
  express.json({ limit: "64kb" }),
  async (req, res) => {
    telemetry.count("infobip");
    try {
      await whatsapp.receiveInfobip(req.body);
    } catch (error) {
      console.error("[whatsapp] Infobip webhook failed:", error.message);
    }
    res.status(200).json({ ok: true });
  },
);
// Infobip's SMS webhooks (delivery reports and forwarded incoming texts): the token is checked before the body is read.
app.post(
  "/api/sms/infobip",
  (req, res, next) => (infobip.verifies(req.query.token) ? next() : res.status(401).end()),
  express.json({ limit: "64kb" }),
  async (req, res) => {
    telemetry.count("infobip");
    try {
      await sms.receiveInfobip(req.body);
    } catch (error) {
      console.error("[sms] Infobip webhook failed:", error.message);
    }
    res.status(200).json({ ok: true });
  },
);
// Microsoft Teams (Azure Bot Service): activities carry no Origin or user session; the Bot Framework's signed token proves
// them (a request that cannot carry one is refused before its body is read).
app.post(
  "/api/teams/messages",
  (req, res, next) => (teams.accepts(req.headers.authorization) ? next() : res.status(teams.enabled ? 401 : 503).end()),
  express.json({ limit: "128kb" }),
  async (req, res) => {
    const verdict = await teams.authenticate(req.headers.authorization, req.body);
    if (!verdict.ok) {
      console.warn(`[teams] refused an activity: ${verdict.reason}`);
      return res.status(401).end();
    }
    telemetry.count("teams");
    try {
      const reply = await teams.receive(req.body);
      if (reply.body) res.status(reply.status).json(reply.body);
      else res.status(reply.status).end();
    } catch (error) {
      console.error("[teams] activity failed:", error.message);
      res.status(500).end();
    }
  },
);
// State-changing requests must come from this app's own pages (CSRF): browsers always send Origin on POST/PATCH.
// Microsoft 365 Copilot, Copilot Studio, Agent 365, other AI agents (MCP and A2A) and connected systems (signals) send no
// Origin or console session: each proves itself before its body is read. A person's Microsoft Entra ID token (MCP and
// A2A) acts as that person; a connector key acts as the person who created it.
const unauthorised = (res, message) => res.status(401).set("WWW-Authenticate", copilot.challenge()).json({ jsonrpc: "2.0", id: null, error: { code: -32001, message } });
const connectorKey = (req, res, next) => {
  const key = copilot.authenticate(req);
  if (key) {
    req.connector = key;
    return next();
  }
  unauthorised(res, "A valid connector key is required (a Bearer atw_… key): an administrator creates one in Integration Hub › Copilot & MCP");
};
const copilotCaller = async (req, res, next) => {
  const principal = await copilot.principal(req);
  if (principal) {
    req.principal = principal;
    return next();
  }
  unauthorised(res, "Sign in with Microsoft Entra ID, or send a connector key (a Bearer atw_… key) an administrator created in Integration Hub › Copilot & MCP");
};
const rpcBody = [express.json({ limit: "64kb" }), (error, _req, res, next) => (error.type === "entity.parse.failed" ? res.status(400).json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error: the body is not JSON" } }) : next(error))];
const rpcReply = (res, r) => {
  res.set({ "Cache-Control": "no-store", ...(r.headers ?? {}) });
  return r.body ? res.status(r.status).json(r.body) : res.status(r.status).end();
};
// The MCP session a client continues (Mcp-Session-Id, given at initialize).
const sessionOf = (req) => {
  const id = req.get("mcp-session-id");
  return typeof id === "string" && /^[\x21-\x7e]{1,128}$/.test(id) ? id : null;
};
// MCP over Streamable HTTP: JSON-RPC POSTs answered with JSON; this server opens no event stream (GET is 405).
app.post("/mcp", copilotCaller, ...rpcBody, async (req, res) => {
  try {
    rpcReply(res, await copilot.mcp(req.body, req.principal, { session: sessionOf(req) }));
  } catch (error) {
    console.error("[copilot] MCP request failed:", error.message);
    res.status(500).json({ jsonrpc: "2.0", id: null, error: { code: -32603, message: "Internal error" } });
  }
});
app.get("/mcp", (_req, res) => res.status(405).set("Allow", "POST, DELETE").json({ error: "This MCP server answers POSTs (JSON-RPC) and opens no event stream" }));
app.delete("/mcp", copilotCaller, (req, res) => res.status(copilot.endSession(sessionOf(req), req.principal) ? 204 : 404).end());
// Agent2Agent: message/send to the workforce (an agent by name, else the Guest Concierge), described by its agent card.
app.post("/a2a", copilotCaller, ...rpcBody, async (req, res) => {
  try {
    rpcReply(res, await copilot.a2a(req.body, req.principal));
  } catch (error) {
    console.error("[copilot] A2A request failed:", error.message);
    res.status(500).json({ jsonrpc: "2.0", id: req.body?.id ?? null, error: { code: -32603, message: "Internal error" } });
  }
});
app.get(["/.well-known/agent-card.json", "/.well-known/agent.json"], (_req, res) => res.set("Cache-Control", "no-store").json(copilot.agentCard()));
// The Agent Mesh's demo partner agents (another operator's NOC, the permits authority, a contractor…): each has its own
// A2A agent card and answers message/send with the key it issued to this organisation.
app.get(["/a2a/partners/:id/.well-known/agent-card.json", "/a2a/partners/:id/.well-known/agent.json"], (req, res) => {
  const card = agentMesh.card(req.params.id);
  return card ? res.set("Cache-Control", "no-store").json(card) : res.status(404).json({ error: "No such agent" });
});
app.post("/a2a/partners/:id", ...rpcBody, async (req, res) => {
  try {
    rpcReply(res, await agentMesh.handle(req.params.id, req.body, req.get("authorization")));
  } catch (error) {
    console.error("[mesh] partner agent failed:", error.message);
    res.status(500).json({ jsonrpc: "2.0", id: req.body?.id ?? null, error: { code: -32603, message: "Internal error" } });
  }
});
// MCP clients that sign people in find out how (RFC 9728): only while Microsoft Entra ID sign-in is set up.
app.get(["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"], (_req, res) => {
  const meta = copilot.protectedResource();
  return meta ? res.set("Cache-Control", "no-store").json(meta) : res.status(404).json({ error: "Microsoft Entra ID sign-in is not set up for the MCP server" });
});
// Integration Hub › Webhooks & signals: a business system's signal (ServiceNow, Power Automate, Field Service, Shifts, the PMS, reviews)
// starts the right AI agent's work, as the person whose connector key it is (scope "ask and act").
app.post(
  "/api/signals/:connector",
  connectorKey,
  express.json({ limit: "64kb" }),
  (error, _req, res, next) => (error.type === "entity.parse.failed" ? res.status(400).json({ error: "The body is not JSON" }) : next(error)),
  async (req, res) => {
    if (!signalHub.has(req.params.connector)) return res.status(404).json({ error: "Unknown connector" });
    const who = copilot.caller(req.connector);
    if (!who) return res.status(429).set("Retry-After", "60").json({ error: "Too many requests: at most 60 a minute per connector key" });
    if (who.scope !== "act") return res.status(403).json({ error: "This connector key may only read: signals need a key that may ask and act" });
    try {
      res.json(await signalHub.ingest(req.params.connector, req.body, { identity: who.identity }));
    } catch (error) {
      if (!error.status) console.error("[signals] intake failed:", error.message);
      res.status(error.status ?? 500).json({ error: error.status ? error.message : "The signal could not be handled right now" });
    }
  },
);
// TM Forum Open APIs for an operator's OSS/BSS (server/tmf.js): a connector key acts as its creator, within that person's
// roles; a key that may only read can read. Errors are TMF630 error bodies.
const tmfError = (res, status, reason, message) => res.status(status).json({ code: String(status), reason, message, status: String(status), "@type": "Error" });
app.all(
  ["/tmf-api", "/tmf-api/{*rest}"],
  (req, res, next) => {
    const key = copilot.authenticate(req);
    if (!key) {
      res.set("WWW-Authenticate", 'Bearer realm="tmf-api"');
      return tmfError(res, 401, "Unauthorized", "Send a connector key (Authorization: Bearer …): an administrator creates one in Integration Hub › Copilot & MCP");
    }
    req.connector = key;
    next();
  },
  express.json({ limit: "64kb" }),
  (error, _req, res, next) => (error.type === "entity.parse.failed" ? tmfError(res, 400, "Bad request", "The body is not JSON") : next(error)),
  async (req, res) => {
    const who = copilot.caller(req.connector);
    if (!who) {
      res.set("Retry-After", "60");
      return tmfError(res, 429, "Too many requests", "At most 60 calls a minute per connector key");
    }
    const proto = String(req.get("x-forwarded-proto") ?? req.protocol).split(",")[0].trim();
    const r = await tmf.handle({ method: req.method, path: req.path.replace(/^\/tmf-api/, "") || "/", query: req.query ?? {}, body: req.body ?? null, identity: who.identity, scope: who.scope, caller: { kind: "key", label: `${who.keyName}${who.client ? ` (${who.client})` : ""}` }, origin: `${proto}://${req.get("host")}` });
    res.status(r.status).set({ "Cache-Control": "no-store", ...r.headers });
    return r.body == null ? res.end() : res.json(r.body);
  },
);
// Booth visitors (MWC Doha): the QR code on the big screen opens /lead on their phone, with no sign-in (Container Apps
// authentication leaves /lead and /api/public/leads open). The form posts from the same origin, is checked and rate
// limited, and nothing about other visitors ever comes back (server/leads.js).
// The visitor's address as the platform's ingress saw it (the last X-Forwarded-For entry is the one it added).
const visitorIp = (req) =>
  String(req.headers["x-forwarded-for"] ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .at(-1) ||
  req.socket.remoteAddress ||
  "unknown";
app.get("/lead", (_req, res) => {
  // The booth's visitor form is a demo tool: with the demo tools off (Admin › Platform) there is no public page.
  if (!platformSettings.demoTools()) return res.status(404).type("text").send("Not found");
  const nonce = randomBytes(16).toString("base64");
  res
    .set({ "Cache-Control": "no-store", "Content-Security-Policy": `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; img-src 'self' data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`, "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" })
    .type("html")
    .send(leadPage({ nonce, interests: LEAD_INTERESTS }));
});
// Signing out lands on the console's sign-in page with a note (it was a page of its own before).
app.get("/signed-out", (_req, res) => res.redirect(302, "/?signed-out=1"));
app.post(
  "/api/public/leads",
  (req, res, next) => (platformSettings.demoTools() ? next() : res.status(404).json({ error: "Not found" })),
  (req, res, next) => (ALLOWED_ORIGINS.has(req.headers.origin) ? next() : res.status(403).json({ error: "Forbidden origin" })),
  express.json({ limit: "8kb" }),
  (error, _req, res, next) => (error.type === "entity.parse.failed" || error.type === "entity.too.large" ? res.status(400).json({ error: "The form could not be read: please try again" }) : next(error)),
  async (req, res) => {
    try {
      const pack = industry.active();
      res.status(201).json(await leads.add(req.body ?? {}, { ip: visitorIp(req), edition: { id: pack.id, name: pack.name }, source: String(req.body?.source ?? ""), bot: Boolean(req.body?.website) }));
    } catch (error) {
      if (!error.status) console.error("[leads] could not save a visitor's details:", error.message);
      res.status(error.status ?? 500).json({ error: error.status ? error.message : "Your details could not be saved: please try again", field: error.field ?? null });
    }
  },
);
// Signing in and out go through the app so both are in the audit log: Microsoft Entra ID sends a person back through
// /signed-in (then to the page they asked for); the account menu's Sign out goes through /signing-out.
app.get("/signed-in", (req, res) => {
  if (signedIn(req)) recordSignIn(req, access.identity(req));
  res.redirect(302, nextPath(req.query.next));
});
app.get("/signing-out", (req, res) => {
  if (signedIn(req)) recordSignOut(req, access.identity(req));
  res.redirect(302, `/.auth/logout?post_logout_redirect_uri=${encodeURIComponent("/?signed-out=1")}`);
});
// Services other than a browser (monitoring tools sending alerts, other systems) call these with their own proof and
// no Origin, so they come before the guard below: server/routes-service/*.js, each checking its own token or signature.
const serviceHelpers = { visitorIp: (req) => visitorIp(req), broadcast: (message) => broadcast(message), allowedOrigins: ALLOWED_ORIGINS };
const SERVICE_ROUTES = path.join(import.meta.dirname, "routes-service");
for (const file of existsSync(SERVICE_ROUTES) ? readdirSync(SERVICE_ROUTES).filter((f) => f.endsWith(".js")).sort() : []) {
  const service = await import(pathToFileURL(path.join(SERVICE_ROUTES, file)).href);
  await service.default?.(app, serviceHelpers);
}
app.use((req, res, next) => {
  if (req.method === "GET" || req.method === "HEAD" || ALLOWED_ORIGINS.has(req.headers.origin)) return next();
  res.locals.auditDenied = { reason: "origin", action: `${req.method} ${req.path}` };
  res.status(403).json({ error: "Forbidden origin" });
});
// Designed scenarios can be long (up to 20 steps of briefs and scripts); a passport photo for self check-in is a few MB;
// Admin uploads brand images (3 MB) and imports branding exports with their images; everything else stays small.
const smallJson = express.json({ limit: "16kb" });
const CHECKIN_SCAN = "/api/checkin/scan";
const BRANDING = "/api/admin/branding";
const FABRIC_REPORTS = "/api/fabric/reports";
// The assistant's question carries the recent conversation the browser keeps.
const ASSISTANT = "/api/assistant";
// A test email (Graph message shape) may carry an invoice of up to 4 MB, base64: only where test emails are allowed.
const INBOX_TEST = "/api/inbox/test";
// A knowledge source can be a document of up to 10 MB, sent as base64; an organisation's logo up to 1 MB.
const KNOWLEDGE = "/api/knowledge/sources";
const BRANDS = "/api/brands";
// Admin › AI control center › Playground: a prompt (in any language) and its instructions.
const AI_PLAYGROUND = "/api/ai/playground";
// A key set in Admin (kept in Key Vault): Agent 365's secrets are a JSON of several, up to 8,000 characters.
const SECRETS = "/api/secrets";
const inboxTests = config.email.inbox.test;
app.use("/api/designer", express.json({ limit: "256kb" }));
// A report the AI built (its plan with every query) is posted back to refine or save it.
app.use(FABRIC_REPORTS, express.json({ limit: "256kb" }));
app.use(ASSISTANT, express.json({ limit: "64kb" }));
app.use(AI_PLAYGROUND, express.json({ limit: "64kb" }));
app.use(SECRETS, express.json({ limit: "64kb" }));
app.use(CHECKIN_SCAN, express.json({ limit: "7mb" }));
app.use(KNOWLEDGE, express.json({ limit: "15mb" }));
app.use(BRANDS, express.json({ limit: "1600kb" }));
app.use(KNOWLEDGE, (error, _req, res, next) => (error.type === "entity.too.large" ? res.status(413).json({ error: "Too large: a document can be up to 10 MB" }) : next(error)));
if (inboxTests) app.use(INBOX_TEST, express.json({ limit: "7mb" }));
app.use(`${BRANDING}/assets`, express.raw({ type: ["image/png", "image/jpeg", "image/webp"], limit: MAX_ASSET_BYTES }), express.json({ limit: "4200kb" }));
app.use(`${BRANDING}/import`, express.json({ limit: "16mb" }));
app.use(BRANDING, express.json({ limit: "64kb" }));
app.use(BRANDING, (error, _req, res, next) => (error.type === "entity.too.large" ? res.status(413).json({ error: "Too large: images can be up to 3 MB and a branding export up to 16 MB" }) : next(error)));
app.use((req, res, next) => (req.path.startsWith("/api/designer") || req.path.startsWith(FABRIC_REPORTS) || req.path.startsWith(ASSISTANT) || req.path === AI_PLAYGROUND || req.path.startsWith(SECRETS) || req.path === CHECKIN_SCAN || req.path.startsWith(BRANDING) || req.path.startsWith(KNOWLEDGE) || req.path.startsWith(BRANDS) || (inboxTests && req.path === INBOX_TEST) ? next() : smallJson(req, res, next)));
// Access management: every changing request needs its permission (server/access.js ROUTES), for whoever it acts as.
app.use(authorize);
// And reading: nothing without a role (the console says so), and a restricted dashboard's data needs its permission.
app.use(authorizeRead);
// The AI calls a request causes are counted for the person signed in (Admin › AI control center).
app.use(aiRequestContext);
// A real deployment turns the demo tools off (Admin › Platform): the booth and simulated faults are refused.
app.use((req, res, next) => (req.method !== "GET" && req.method !== "HEAD" && !platformSettings.demoTools() && DEMO_ROUTES.some((p) => p.test(req.path)) ? res.status(423).json({ error: "The demo tools are off for this deployment (Admin › Platform): a Global Administrator can turn them on.", demoTools: false }) : next()));

app.get("/api/config", (_req, res) => {
  res.json({
    hotelName: config.hotel.name,
    hotelBrand: config.hotel.brand,
    hotelTagline: config.hotel.tagline,
    productName: config.hotel.product,
    agentName: AGENTS.concierge.name,
    callerId: config.acs.callerId,
    today: hotelToday(),
    timeZone: config.hotel.timeZone,
    purposes: Object.fromEntries(Object.entries(PURPOSES).map(([key, value]) => [key, value.label])),
    roomTypes: Object.keys(ROOM_TYPES),
    models: { voice: config.voiceLive.model, transcribe: config.voiceLive.transcribeModel, notes: config.chat.deployment || null, embeddings: config.embeddings.deployment },
    avatar: { character: config.voiceLive.avatarCharacter, style: config.voiceLive.avatarStyle },
    searchIndex: config.search.index,
    transport: {
      agentName: AGENTS.transport.name,
      vendorName: VENDOR.name,
      vendorPhone: CONTACTS.transport_vendor.phone || null,
      vendorEmail: CONTACTS.transport_vendor.realEmail || null,
      dispatcherName: CONTACTS.transport_vendor.standIn?.name ?? null,
    },
    finance: { managerName: CONTACTS.finance_manager.name, approvalThreshold: config.finance.approvalThreshold },
    email: { sender: config.email.sender || null, mailbox: config.email.mailbox || null, demoInbox: config.email.demoInbox || null, limitPerMinute: config.email.limitPerMinute, limitPerHour: config.email.limitPerHour, exchangeLimitPerMinute: config.email.exchangeLimitPerMinute, inbox: { reading: inbox.enabled, testEmails: inboxTests } },
    whatsapp: { number: whatsapp.businessNumber, provider: whatsapp.provider, aiReplies: config.whatsapp.aiReplies },
    sms: { from: config.sms.from || null, countries: config.sms.countries, infobip: infobip.smsAvailable ? infobip.smsSender : null },
    inbound: { enabled: inbound.status.enabled, number: config.acs.callerId },
    // Only the hosted app places and answers phone calls; a copy on a developer's laptop rehearses with AI stand-ins.
    hosted: config.hosted,
    repository: config.repository,
    playbooks: Object.fromEntries(Object.values(PLAYBOOKS).map((p) => [p.type, { label: p.label, lead: p.lead, staffMinutes: STAFF_MINUTES[p.type] ?? valueModel().otherMissionMinutes }])),
    issueTypes: Object.fromEntries([...Object.entries(ISSUE_TYPES).map(([key, t]) => [key, t.label]), ["wifi", "Wi-Fi / internet"]]),
    fabric: { enabled: fabric.enabled, workspace: config.fabric.workspaceName || null, database: fabric.database || null, links: fabricLinks() },
    checkin: { available: checkins.available && passportCheckIn(), model: "Azure Document Intelligence · prebuilt ID document" },
    // The walk-up avatar: the hotel's lobby concierge, QNBN's assistant for staff, or the edition's front desk.
    studio: { mode: staffMode() ? "staff" : "visitors" },
    dynamics: { enabled: dynamics.enabled, sales: config.dynamics.sales || null, service: config.dynamics.service || null, contactCenter: config.dynamics.contactCenter || null },
    industry: (({ id, name, brand, terms }) => ({ id, name, brand, terms }))(industry.active()),
    user: signedInSummary(_req),
  });
});

app.get("/api/team", (_req, res) => res.json(teamView()));
// The faces any agent can be given (AI-generated studio portraits); one agent's picture is set further down (accessRoute).
app.get("/api/agents/gallery", (_req, res) => res.json({ faces: faceGallery() }));

// ---- scenario designer (saved in Azure SQL) ----
const CONTACT_PARAM = /^[a-z][a-z0-9_]{1,39}$/;
const SCENARIO_PARAM = /^SC-[0-9A-F]{6}$/;

/** Designer errors carry a status and the list of problems for the form; anything else is a 500. */
const designerRoute = (handler) => async (req, res) => {
  try {
    await handler(req, res);
  } catch (error) {
    if (!error.status) throw error;
    res.status(error.status).json({ error: error.message, errors: error.errors ?? null, ...refusal(error) });
  }
};

/** A JSON route whose errors with a status go back to the console as { error }; anything else is a 500. */
const errorRoute = (handler) => async (req, res) => {
  try {
    res.json(await handler(req));
  } catch (error) {
    if (!error.status) throw error;
    res.status(error.status).json({ error: error.message, ...(error.errors ? { errors: error.errors } : {}), ...refusal(error) });
  }
};

// An agent's job rules refused a person's start: every console says why, like any refusal by Access management. A
// guardrail's refusal names its policy, so the console links to it.
function refusal(error) {
  return { ...(error.guardrail ? { guardrail: error.guardrail } : {}), ...(error.denied ? { denied: true, action: error.action ?? null } : error.jobRule ? { jobRule: error.jobRule } : {}) };
}

/** The person in the console, for the lead agent's job rules: their name and roles from Access management. */
function operatorOf(req) {
  const identity = req.identity ?? access.identity(req);
  return { name: identity.name, roles: access.effective(identity).roles.map((r) => ({ id: r.role.id, name: r.role.name })) };
}

/** Starts a mission (fn) as the person in the console: the engine checks whether they may give the lead agent this work. */
const asOperator = (req, fn, job = null) => workflows.asOperator(operatorOf(req), fn, job);

// ---- Admin: the organisation's branding (names, logos, imagery, theme, terms, footer, agent pictures, home page) ----
// Validation errors list every problem ({ error, errors }) so the Admin page can show them all.
const brandingRoute = (handler) => designerRoute(async (req, res) => res.json(await handler(req)));
/** A branding route that changes what everyone sees: recorded in the audit trail with what it changed (nothing changed, nothing recorded). */
const auditedBranding = (action, handler) =>
  brandingRoute(async (req) => {
    const before = branding.view();
    const after = await handler(req);
    const changes = brandingChanges(before, after);
    if (changes.length) access.audit(req.identity ?? access.identity(req), { category: "settings", action, target: "Brand & look", detail: changes.join(" · ") });
    return after;
  });
app.get("/api/branding", (_req, res) => res.json(branding.view()));
app.get(BRANDING, (_req, res) => res.json(branding.adminView()));
app.put(BRANDING, auditedBranding("Changed the branding", (req) => branding.save(req.body)));
app.post(`${BRANDING}/reset`, auditedBranding("Reset the branding to the edition's defaults", (req) => branding.reset({ keepHomePage: req.body?.keepHomePage === true })));
// An image as the raw body (image/png, image/jpeg, image/webp) or as JSON { data: "data:image/...;base64,..." }.
app.post(`${BRANDING}/assets`, brandingRoute((req) => {
  const match = Buffer.isBuffer(req.body) ? null : /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(req.body?.data ?? ""));
  const image = Buffer.isBuffer(req.body) ? req.body : match ? Buffer.from(match[2], "base64") : null;
  if (!image) throw Object.assign(new Error("Send a PNG, JPEG or WebP image"), { status: 400 });
  return branding.saveAsset(image);
}));
app.get(`${BRANDING}/export`, async (_req, res) => {
  const kit = await branding.exportKit();
  res.set("Content-Disposition", `attachment; filename="branding-${kit.edition}-${kit.exportedAt.slice(0, 10)}.json"`).json(kit);
});
app.post(`${BRANDING}/import`, auditedBranding("Imported a branding kit", (req) => branding.importKit(req.body)));

// ---- Admin › Dashboards: the home page's dashboards, their names and who sees each one (server/dashboards.js) ----
// Every console reads them (the tabs and their names); changing them needs Branding and Admin (Access management).
const adminRoute = (handler) => errorRoute((req) => handler(req, req.identity ?? access.identity(req)));
app.get("/api/dashboards", (_req, res) => res.set("Cache-Control", "no-store").json(dashboards.view()));
app.put(
  "/api/admin/dashboards",
  adminRoute(async (req, identity) => {
    const before = dashboards.view();
    const after = await dashboards.save(req.body ?? {}, identity);
    const changes = dashboardChanges(before, after);
    if (changes.length) access.audit(identity, { category: "dashboard", action: "Changed the dashboards", target: "Network today", detail: changes.join(" · ") });
    return after;
  }),
);
app.delete(
  "/api/admin/dashboards",
  adminRoute(async (_req, identity) => {
    const after = await dashboards.reset(identity);
    access.audit(identity, { category: "dashboard", action: "Reset the dashboards' names and restrictions", target: "Network today" });
    return after;
  }),
);

// ---- Admin › Platform: switches a Global Administrator sets for a deployment (server/platform-settings.js) ----
// With them, whether the deployment may change its industry at all (Admin › Industry): the consoles hide the Industry
// studio while it may not.
const platformView = () => ({ ...platformSettings.view(), industryChanges: industry.switchingStatus().enabled });
app.get("/api/platform", (_req, res) => res.set("Cache-Control", "no-store").json(platformView()));
app.put(
  "/api/admin/platform",
  adminRoute(async (req, identity) => {
    const { view, changed } = await platformSettings.save(req.body ?? {}, identity);
    if (changed) access.audit(identity, { category: "platform", action: view.demoTools ? "Turned the demo tools on" : "Turned the demo tools off", target: "Platform", detail: view.demoTools ? "The booth, simulated faults and the autopilot's simulated signals are available" : "The booth, simulated faults and the autopilot's simulated signals are off" });
    return platformView();
  }),
);

// ---- Admin › customization: what a Global Administrator changes in the app instead of in code (server/settings.js) ----
// Features define their own groups; the ones only the console reads (navigation, displays) are in server/customize/.
for (const file of readdirSync(path.join(import.meta.dirname, "customize")).filter((f) => f.endsWith(".js")).sort()) {
  await import(pathToFileURL(path.join(import.meta.dirname, "customize", file)).href);
}
// Feature routes (server/routes/*.js): each registers its own routes on the app, and their permissions with
// access.addRules (a changing route without a rule is the Global Administrator's alone, and reported as a gap).
const routeHelpers = { adminRoute, errorRoute, broadcast: (message) => broadcast(message) };
for (const file of readdirSync(path.join(import.meta.dirname, "routes")).filter((f) => f.endsWith(".js")).sort()) {
  const feature = await import(pathToFileURL(path.join(import.meta.dirname, "routes", file)).href);
  await feature.default?.(app, routeHelpers);
}
// Anyone with a role reads the groups the console needs (Access management's read guard); a Global Administrator all.
app.get("/api/settings", (req, res) => res.set("Cache-Control", "no-store").json(settings.view({ admin: access.effective(req.identity ?? access.identity(req)).all, edition: industry.active().id })));
app.put(
  "/api/admin/settings/:groupId",
  adminRoute(async (req, identity) => {
    const { group, changes } = await settings.save(req.params.groupId, req.body?.values ?? {}, identity);
    if (changes.length) access.audit(identity, { category: "settings", action: `Changed ${group.title}`, target: group.area, detail: changes.join(" · ") });
    return group;
  }),
);
app.delete(
  "/api/admin/settings/:groupId",
  adminRoute(async (req, identity) => {
    const { group, changed } = await settings.reset(req.params.groupId);
    if (changed) access.audit(identity, { category: "settings", action: `Reset ${group.title} to the defaults`, target: group.area });
    return group;
  }),
);

// ---- Admin › Integrations: the customer's Dynamics 365 and Microsoft Fabric, set up in the app (server/integration-settings.js) ----
const INTEGRATION = /^(dynamics|fabric)$/;
const integrationKind = (req) => {
  if (!INTEGRATION.test(req.params.kind)) throw Object.assign(new Error("Unknown integration"), { status: 404 });
  return req.params.kind;
};
const KIND_NAME = { dynamics: "Dynamics 365", fabric: "Microsoft Fabric" };
// Phone calls and avatar conversations in progress (not the autopilot's practice calls): a switch or a restart waits for them.
const voiceCalls = () => liveCalls.list().filter((c) => c.transport !== "simulated").length + kioskCalls.size;
// Admin's "Restart now" (settings that apply when the app restarts) waits for these too.
appRestart.countCallsWith(voiceCalls);
app.get("/api/integrations/settings", (_req, res) => res.set("Cache-Control", "no-store").json(integrationSettings.view()));
app.post("/api/integrations/settings/:kind/test", adminRoute((req) => integrationSettings.test(integrationKind(req), req.body ?? {})));
app.put(
  "/api/integrations/settings/:kind",
  adminRoute(async (req, identity) => {
    const kind = integrationKind(req);
    const view = await integrationSettings.save(kind, req.body ?? {}, identity);
    const set = view[kind].fields.filter((f) => f.saved).map((f) => `${f.label}: ${f.saved}`);
    access.audit(identity, { category: "integration", action: `Saved the ${KIND_NAME[kind]} connection`, target: KIND_NAME[kind], detail: set.join(" · ") || `${KIND_NAME[kind]} off` });
    return view;
  }),
);
app.delete(
  "/api/integrations/settings/:kind",
  adminRoute(async (req, identity) => {
    const kind = integrationKind(req);
    const view = await integrationSettings.reset(kind);
    access.audit(identity, { category: "integration", action: `Went back to the deployment's ${KIND_NAME[kind]} connection`, target: KIND_NAME[kind] });
    return view;
  }),
);
app.post(
  "/api/integrations/settings/apply",
  adminRoute(async (_req, identity) => {
    const result = await integrationSettings.apply({ busy: voiceCalls });
    access.audit(identity, { category: "integration", action: result.restarting ? "Restarted the app to apply the saved connections" : "Saved connections wait for a restart", target: "Integrations" });
    return result;
  }),
);
// Uploaded brand images: content-addressed (the name is its hash), so they are cached for good.
app.get("/brand-assets/:file", (req, res) => {
  if (!ASSET_FILE.test(req.params.file)) return res.status(404).end();
  res.sendFile(req.params.file, { root: ASSET_DIR, dotfiles: "deny", maxAge: "365d", immutable: true, headers: { "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'" } }, (error) => {
    if (error && !res.headersSent) res.status(404).end();
  });
});

const designerView = () => {
  const view = designer.view();
  return {
    ...view,
    // Each agent's autonomy as Access management enforces it, so the Agent Studio shows what the other screens show.
    agents: view.agents.map((a) => ({ ...a, access: agentAccess.autonomy(a.key).level })),
    builtIns: Object.values(PLAYBOOKS)
      .filter((p) => BUILT_IN_INFO[p.type])
      .map((p) => ({ type: p.type, label: p.label, lead: p.lead, trigger: BUILT_IN_INFO[p.type].trigger, description: BUILT_IN_INFO[p.type].describe(AGENTS), contacts: BUILT_IN_CONTACTS[p.type] ?? [], steps: p.steps.map((s) => ({ actor: s.actor, title: s.title })) })),
    // Record triggers: where each stands (last look, what matched, the runs it started).
    watches: Object.fromEntries(view.scenarios.filter((s) => s.trigger?.type === "record").map((s) => [s.id, designerWatch.status(s)])),
    // The people at vendors and partners (Dynamics 365) a step can reach, for the recipient pickers.
    vendorPeople: vendorDirectory.people(),
  };
};

app.get("/api/designer", (_req, res) => res.json(designerView()));
app.post("/api/designer/reconnect", designerRoute(async (_req, res) => {
  await designer.load();
  res.json(designerView());
}));

app.param("contactKey", (req, res, next, key) => (CONTACT_PARAM.test(key) ? next() : res.status(404).json({ error: "Contact not found" })));
app.param("agentKey", (req, res, next, key) => (AGENTS[key] ? next() : res.status(404).json({ error: "Agent not found" })));
app.param("scenarioId", (req, res, next, id) => (SCENARIO_PARAM.test(id) ? next() : res.status(404).json({ error: "Scenario not found" })));

app.post("/api/designer/contacts", designerRoute(async (req, res) => res.status(201).json(await designer.saveContact(null, req.body ?? {}))));
app.put("/api/designer/contacts/:contactKey", designerRoute(async (req, res) => res.json(await designer.saveContact(req.params.contactKey, req.body ?? {}))));
app.post("/api/designer/contacts/:contactKey/reset", designerRoute(async (req, res) => res.json(await designer.resetContact(req.params.contactKey))));
app.delete("/api/designer/contacts/:contactKey", designerRoute(async (req, res) => {
  await designer.deleteContact(req.params.contactKey);
  res.json({ ok: true });
}));

// While another industry recasts the built-in agents, the Agent Studio's hotel profiles stay as they are: a save there is
// the edition's own profile of the agent (server/agent-profiles.js, also Admin › Agents), so it works in every edition.
const editionAgent = (handler, { reset = false } = {}) => async (req, res, next) => {
  const pack = industry.active();
  const key = req.params.agentKey;
  if (pack.id === "hospitality" || AGENTS[key]?.custom) return handler(req, res, next);
  try {
    const identity = req.identity ?? access.identity(req);
    if (reset) await resetAgentProfile(pack.id, key, identity);
    else await saveAgentProfile(pack.id, key, studioAgent(req.body), identity);
    res.json(designerView().agents.find((a) => a.key === key) ?? null);
  } catch (error) {
    if (!error.status) throw error;
    res.status(error.status).json({ error: error.message, errors: error.errors ?? null });
  }
};
// An agent's edition, origin and expiry are the app's to set (an industry pack, the orchestrator), never a request's.
const studioAgent = (body) => {
  const { industry: _edition, origin: _origin, expiresAt: _expires, createdBy: _by, ...input } = body && typeof body === "object" ? body : {};
  return input;
};
app.put("/api/designer/agents/:agentKey", editionAgent(designerRoute(async (req, res) => res.json(await designer.saveAgent(req.params.agentKey, studioAgent(req.body))))));
app.post("/api/designer/agents/:agentKey/reset", editionAgent(designerRoute(async (req, res) => res.json(await designer.resetAgent(req.params.agentKey))), { reset: true }));
// The Agent Studio: new agents, an AI draft from a description, a test chat with any agent, and each agent's memory.
app.post("/api/designer/agents", designerRoute(async (req, res) => res.status(201).json(await designer.createAgent(studioAgent(req.body)))));
app.delete("/api/designer/agents/:agentKey", designerRoute(async (req, res) => {
  await designer.deleteAgent(req.params.agentKey, workflows.list().filter((w) => !["completed", "rejected", "cancelled", "failed"].includes(w.status)));
  res.json({ ok: true });
}));
const aiRoute = (handler) => designerRoute(async (req, res) => {
  try {
    res.json(await handler(req));
  } catch (error) {
    if (error.status) throw error;
    console.error("[studio] AI request failed:", error.message);
    throw Object.assign(new Error(startError("The AI could not answer", error)), { status: 502 });
  }
});
app.post("/api/designer/agents/draft", aiRoute((req) => draftAgent(req.body?.description)));
// "Hire an agent for this process": a new specialist and its process, drafted together from one description.
app.post("/api/designer/agents/hire", aiRoute((req) => draftHire(req.body?.description)));
// A draft that is not created yet: its chat ("Try it") and the Agent access it would start with.
app.post("/api/designer/agents/try", aiRoute((req) => tryAgent(req.body?.profile, req.body?.messages)));
app.post("/api/designer/agents/access", (req, res) => res.json(startingAccess(req.body ?? {})));
app.post("/api/designer/agents/:agentKey/test", aiRoute((req) => testAgent(req.params.agentKey, req.body?.messages)));
app.post("/api/designer/scenarios/draft", aiRoute(async (req) => {
  const { scenario, warnings } = await draftProcess(req.body?.description);
  const { id: _id, ...draft } = scenario;
  return { scenario: draft, warnings };
}));
const MEMORY_ID = /^MEM-[0-9A-F]{6}$/;
app.get("/api/agents/:agentKey/memory", (req, res) => res.json(agentMemory.list(req.params.agentKey)));
app.post("/api/agents/:agentKey/memory", errorRoute((req) => agentMemory.add(req.params.agentKey, { text: req.body?.text, pinned: req.body?.pinned === true, subject: null, source: { kind: "manual" } })));
app.patch("/api/agents/:agentKey/memory/:memoryId", errorRoute((req) => {
  if (!MEMORY_ID.test(req.params.memoryId)) throw Object.assign(new Error("Memory not found"), { status: 404 });
  return agentMemory.update(req.params.memoryId, { pinned: req.body?.pinned, text: req.body?.text });
}));
app.delete("/api/agents/:agentKey/memory/:memoryId", errorRoute(async (req) => {
  if (!MEMORY_ID.test(req.params.memoryId)) throw Object.assign(new Error("Memory not found"), { status: 404 });
  await agentMemory.remove(req.params.memoryId);
  return { ok: true };
}));

// ---- the Industry Accelerator: the same platform re-targeted at banking, retail, healthcare or any industry ----
const PACK_ID = /^[a-z][a-z0-9-]{1,30}$/;
// Turned off for the deployment (Admin › Industry), nothing in the Industry studio runs: no drafting, installing or removing.
const industryOff = () => Object.assign(new Error("Industry changes are turned off for this deployment. A Global Administrator turns them on in Admin › Industry."), { status: 423, switching: false });
const packRoute = (handler) => errorRoute(async (req) => {
  if (req.params.packId && !PACK_ID.test(req.params.packId)) throw Object.assign(new Error("Unknown industry pack"), { status: 404 });
  if (!industry.switchingStatus().enabled) throw industryOff();
  try {
    return await handler(req);
  } catch (error) {
    if (error.status) throw error;
    console.error("[industry]", error.message);
    throw Object.assign(new Error(startError("The industry pack could not be prepared", error)), { status: 502 });
  }
});
app.get("/api/industry", (_req, res) => res.json(industry.view()));
// The industry picker every console shows on its first visit (and from Industry in the top bar): the editions, the one
// running for everyone on this link and when it was switched.
app.get("/api/industry/editions", (_req, res) => res.set("Cache-Control", "no-store").json(industry.editions()));
// Step one of changing the industry (Global Administrator only, Access management): allow it for a while, or lock it.
app.post(
  "/api/industry/change",
  errorRoute(async (req) => {
    const identity = req.identity ?? access.identity(req);
    const allowed = req.body?.allowed === true;
    const status = await industry.allowChange(allowed, { minutes: req.body?.minutes ?? 30, by: identity.name, reason: allowed ? null : "Locked by hand" });
    access.audit(identity, { category: "industry", action: allowed ? "Allowed changing the industry" : "Locked industry changes", target: industry.active().name, detail: allowed ? `until ${new Date(status.until).toLocaleTimeString("en-GB", { timeZone: config.hotel.timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" })} (Doha), or until the next switch` : "" });
    return status;
  }),
);
// Before any of that: whether this deployment may change its industry at all (off by default). Turning it on takes the
// phrase typed in full, so it is never a slip of the mouse; turning it off locks everything at once.
const SWITCHING_PHRASE = "enable industry changes";
app.post(
  "/api/industry/switching",
  errorRoute(async (req) => {
    const identity = req.identity ?? access.identity(req);
    const enabled = req.body?.enabled === true;
    if (enabled && String(req.body?.confirm ?? "").trim().replace(/\s+/g, " ").toLowerCase() !== SWITCHING_PHRASE) throw Object.assign(new Error(`To turn industry changes on, type: ${SWITCHING_PHRASE}`), { status: 400, confirm: SWITCHING_PHRASE });
    const status = await industry.setSwitching(enabled, { by: identity.name });
    access.audit(identity, { category: "industry", action: enabled ? "Turned industry changes on for the deployment" : "Turned industry changes off for the deployment", target: industry.active().name, detail: enabled ? "Each change still needs to be allowed for a while, then confirmed with the edition's name" : "The industry studio, the switch and drafting editions are off" });
    return status;
  }),
);
/**
 * Switches the edition (step two: allowed in Admin › Industry, then confirmed with the edition's name typed in full). A
 * voice call keeps the edition it started in: the switch waits for it (409). The autopilot's practice calls end, as on a
 * demo reset, and the dialer holds until the new edition is in place. Every switch locks industry changes again. With
 * ?stream=1 each part is reported as it is done (one JSON object per line), then the before-and-after summary.
 */
app.post("/api/industry/apply", async (req, res) => {
  const id = String(req.body?.id ?? "");
  const pack = PACK_ID.test(id) ? industry.pack(id) : null;
  if (!pack) return res.status(404).json({ error: "Unknown industry pack" });
  if (!industry.switchingStatus().enabled) return res.status(423).json({ error: industryOff().message, locked: true, switching: false });
  if (!industry.changeStatus().allowed) return res.status(423).json({ error: "Changing the industry is locked. A Global Administrator allows it first in Admin › Industry (for up to two hours, or until the next switch).", locked: true });
  if (!industry.confirms(pack, req.body?.confirm)) return res.status(400).json({ error: `To confirm, type the edition's name: ${pack.name}`, confirm: pack.name });
  // Phone calls and avatar conversations keep the edition they started in (the autopilot's practice calls do not).
  const voice = voiceCalls();
  if (voice) return res.status(409).json({ error: `${voice === 1 ? "A call is" : `${voice} calls are`} in progress: switch industries when ${voice === 1 ? "it has" : "they have"} ended. Practice calls end by themselves.`, calls: voice });
  // One switch at a time: another console's switch is refused before it ends anything.
  const busy = industry.applying();
  if (busy) return res.status(409).json({ error: `The console is switching to ${busy.name} right now: try again when it has finished.`, applying: busy });
  const stream = req.query.stream === "1";
  const send = (event) => stream && !res.writableEnded && res.write(`${JSON.stringify(event)}\n`);
  if (stream) res.status(200).set({ "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" }).flushHeaders();
  const before = industry.snapshot();
  try {
    const result = await withDialerHeld(async () => {
      const practice = liveCalls.list().filter((c) => c.transport === "simulated");
      await Promise.all(practice.map((c) => liveCalls.hangUp(c.id, `the platform switched to the ${pack.name} edition`)));
      send({ type: "step", step: "practice", detail: practice.length ? `${practice.length} practice call${practice.length === 1 ? "" : "s"} ended; the autopilot carries on in the new edition` : "No practice call was running" });
      return industry.apply(id, designer, { step: (step, detail) => send({ type: "step", step, detail }) });
    });
    await autopilot.retarget().catch((error) => console.error("[autopilot] signals not re-worded:", error.message));
    // Every switch locks industry changes again: the next one takes both steps once more.
    const switcher = req.identity ?? access.identity(req);
    await industry.allowChange(false, { by: switcher.name, reason: `Locked after the switch to ${pack.name}` }).catch((error) => console.error("[industry] could not lock again:", error.message));
    access.audit(switcher, { category: "industry", action: "Switched the industry", target: `${before.name ?? "the previous edition"} → ${pack.name}`, detail: "Industry changes locked again" });
    const after = industry.snapshot();
    const look = branding.view();
    const views = look.vocab.views;
    const words = Object.entries(look.vocab.words).filter(([from, to]) => from !== to).length;
    send({ type: "step", step: "branding", detail: `${look.identity.organizationName} · ${PRESETS[look.theme.preset]?.name ?? "custom"} theme` });
    send({ type: "step", step: "terminology", detail: words ? `${words} words and phrases in ${pack.name.toLowerCase()} language` : "The hotel's own words" });
    send({ type: "step", step: "menus", detail: [views.dashboard ?? look.terms.today, hasTwin(pack) || !hasMap(pack) ? "3D Digital Twin" : null, id === "telecom" || hasMap(pack) ? "Live Operations" : null].filter(Boolean).join(" · ") });
    send({ type: "step", step: "prompts", detail: id === "hospitality" ? "Every agent speaks as the hotel again" : `Agents, emails, WhatsApp and SMS speak ${pack.name.toLowerCase()}` });
    const body = { ...result, summary: industry.compare(before, after) };
    if (!stream) return res.json(body);
    send({ type: "result", result: body });
    res.end();
  } catch (error) {
    const status = error.status ?? 502;
    const message = error.status ? error.message : startError("The industry pack could not be prepared", error);
    if (!error.status) console.error("[industry]", error.message);
    if (!stream) return res.status(status).json({ error: message });
    send({ type: "error", error: message, status });
    res.end();
  }
});
// Drafting a pack takes a minute or two: it runs in the background and the console follows its job.
app.post("/api/industry/generate", packRoute((req) => industry.startGeneration({ industry: req.body?.industry, description: req.body?.description })));
app.get("/api/industry/generate/:jobId", (req, res) => {
  try {
    res.set("Cache-Control", "no-store").json(industry.generation(String(req.params.jobId).slice(0, 20)));
  } catch (error) {
    res.status(error.status ?? 500).json({ error: error.message });
  }
});
app.post("/api/industry/:packId/install", packRoute((req) => industry.install(req.params.packId, designer)));
app.post("/api/industry/:packId/chat", packRoute((req) => industry.chat(req.params.packId, req.body?.messages)));
app.delete("/api/industry/:packId", packRoute(async (req) => {
  await industry.remove(req.params.packId);
  return { ok: true };
}));

// ---- an edition built on the edition kit: its QNBN-style home page, operations board, records and acronyms ----
const KIT_TAB = /^[a-z][a-z0-9-]{1,24}$/;
const kitRoute = (read) => (req, res) => {
  const pack = industry.active();
  if (!modelOf(pack)) return res.status(404).json({ error: `The ${pack.name} edition has its own home page and records` });
  if (req.params.tab && !KIT_TAB.test(req.params.tab)) return res.status(404).json({ error: "No such list" });
  try {
    const body = read(pack, req);
    if (body == null) return res.status(404).json({ error: "Not found" });
    res.set("Cache-Control", "no-store").json(body);
  } catch (error) {
    console.error("[edition]", error.message);
    res.status(500).json({ error: "The edition's records could not be read" });
  }
};
const agentNameOf = (key) => AGENTS[key]?.name ?? key;
app.get("/api/edition", (_req, res) => {
  const pack = industry.active();
  res.json(modelOf(pack) ? { kit: true, id: pack.id, name: pack.name, organisation: pack.brand?.name ?? pack.name, derived: !pack.model, tabs: recordTabs(pack), twin: hasTwin(pack) } : { kit: false, id: pack.id });
});
// The industry's 3D digital twin (server/edition-twin.js): its assets with their live alarms and sensors' readings, the
// same on every console, and the real alarms raised here (a monitoring system's, the Showcase's) on the assets they name
// with their missions' progress. `?subject=` picks which one of a twin with subjects is on screen (an ATM).
app.get("/api/edition/twin", (req, res) => {
  try {
    const subject = typeof req.query.subject === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(req.query.subject) ? req.query.subject : null;
    const pack = industry.active();
    const now = Date.now();
    const incidents = incidentsOf(pack, networkAlarms.recent(pack.id), (id) => workflows.get(id), now, booth.lastResetAt);
    const body = twinOf(pack, { now, subject, incidents });
    if (!body) return res.status(404).json({ error: "This edition has no 3D digital twin" });
    res.set("Cache-Control", "no-store").json(body);
  } catch (error) {
    console.error("[twin]", error.message);
    res.status(500).json({ error: "The 3D digital twin could not be read" });
  }
});
app.get("/api/edition/overview", kitRoute((pack) => editionOverview(pack)));
app.get("/api/edition/board", kitRoute((pack) => editionBoard(pack)));
app.get("/api/edition/pulse", kitRoute((pack) => editionPulse(pack)));
app.get("/api/edition/records/:tab", kitRoute((pack, req) => editionRecords(pack, req.params.tab, { q: String(req.query.q ?? "").slice(0, 80), agentName: agentNameOf })));
app.get("/api/edition/records/:tab/:id", kitRoute((pack, req) => editionRecord(pack, req.params.tab, String(req.params.id).slice(0, 40), { agentName: agentNameOf })));
// Live Operations in an edition built on the kit: its value chain on Azure Maps, the live alarms where they happen and
// the crews on their way (server/edition-map.js). `?live=1` is the moving part only, for a screen that has the rest.
// Any edition's map can be read without switching to it: the booth's tour of the industries.
const mapRoute = (pack, req, res) => {
  try {
    const body = pack && mapOf(pack, { live: req.query.live === "1" });
    if (!body) return res.status(404).json({ error: "This edition has no live map" });
    res.set("Cache-Control", "no-store").json({ ...body, active: pack.id === industry.active().id, maps: { clientId: config.maps.clientId || null, ready: Boolean(config.maps.clientId) } });
  } catch (error) {
    console.error("[edition] map:", error.message);
    res.status(500).json({ error: "The live map could not be read" });
  }
};
app.get("/api/edition/map", (req, res) => mapRoute(industry.active(), req, res));
app.get("/api/edition/maps", (_req, res) => res.set("Cache-Control", "no-store").json({ active: industry.active().id, editions: mapEditions((id) => industry.pack(id)) }));
app.get("/api/edition/maps/:editionId", (req, res) => (/^[a-z][a-z0-9-]{1,30}$/.test(req.params.editionId) ? mapRoute(industry.pack(req.params.editionId), req, res) : res.status(404).json({ error: "No such edition" })));

// The QR code the big screen shows (it opens /lead on a visitor's phone) and how many left their details: never who.
function qrSvg(text) {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const quiet = 2;
  let d = "";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + quiet} ${r + quiet}h1v1h-1z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n + quiet * 2} ${n + quiet * 2}" shape-rendering="crispEdges" role="img" aria-label="QR code"><rect width="100%" height="100%" fill="#ffffff"/><path d="${d}" fill="#071a36"/></svg>`;
}
app.get("/api/leads/qr", (req, res) => {
  const origin = config.publicHost ? `https://${config.publicHost}` : `${req.protocol}://${req.get("host")}`;
  const url = `${origin}/lead?src=qr`;
  res.set("Cache-Control", "no-store").json({ url, display: `${origin.replace(/^https?:\/\//, "")}/lead`, svg: qrSvg(url), stats: leads.stats() });
});
// The booth's leads (a demo tool, not offered in Admin): visitors' personal details, for those who may read personal data. When the console is open to
// everyone (Container Apps authentication lets visitors in without signing in), they also take a signed-in account of
// the organisation: the QR code's counts stay open, the people behind them never are. Without Container Apps
// authentication there is no sign-in to ask for (the roles alone decide, as before).
const LEADS_SIGN_IN = `/.auth/login/aad?post_login_redirect_uri=${encodeURIComponent("/?view=admin")}`;
app.use("/api/leads", (req, res, next) => {
  if (req.path === "/qr" || !config.publicHost || !config.access.signIn || signedInUser(req).signedIn) return next();
  return res.status(401).set("Cache-Control", "no-store").json({ error: "Sign in with your organisation's account to see the booth leads", signIn: LEADS_SIGN_IN });
});
const leadsRoute = (handler) => (req, res) => {
  const verdict = access.check(whoIs(req), "view.guests");
  if (!verdict.ok) return res.status(403).json({ error: verdict.message, denied: true });
  return handler(req, res);
};
app.get("/api/leads", leadsRoute((_req, res) => res.set("Cache-Control", "no-store").json({ stats: leads.stats(), notify: Boolean(config.leads.notify), leads: leads.list() })));
app.get(
  "/api/leads/export.csv",
  leadsRoute((_req, res) =>
    res
      .set({ "Cache-Control": "no-store", "Content-Disposition": `attachment; filename="mwc-doha-leads-${new Date().toISOString().slice(0, 10)}.csv"` })
      .type("text/csv")
      .send(`\uFEFF${leads.csv()}`),
  ),
);
app.param("leadId", (req, res, next, id) => (/^LD-[0-9A-F]{6}$/.test(id) ? next() : res.status(404).json({ error: "No such lead" })));
app.delete("/api/leads/:leadId", errorRoute((req) => leads.remove(req.params.leadId)));
app.post("/api/leads/:leadId/notify", errorRoute((req) => leads.resend(req.params.leadId)));

// Customers: the guests a presenter builds demos with (saved in Azure SQL, back after every demo reset).
app.param("guestId", (req, res, next, id) => (/^G\d{4}$/.test(id) ? next() : res.status(404).json({ error: "Customer not found" })));
app.post("/api/designer/customers", designerRoute(async (req, res) => res.status(201).json(await designer.saveCustomer(null, req.body ?? {}))));
// Any guest in the CRM (by their booking reference) made a demo guest; the one already made from it comes back as it is.
app.post("/api/designer/customers/from-crm", designerRoute(async (req, res) => {
  const made = await makeDemoGuest(req.body?.ref);
  res.status(made.existing ? 200 : 201).json(made);
}));
app.put("/api/designer/customers/:guestId", designerRoute(async (req, res) => res.json(await designer.saveCustomer(req.params.guestId, req.body ?? {}))));
app.post("/api/designer/customers/:guestId/reset", designerRoute(async (req, res) => res.json(await designer.resetCustomer(req.params.guestId))));
app.delete("/api/designer/customers/:guestId", designerRoute(async (req, res) => {
  const id = req.params.guestId;
  const done = new Set(["completed", "rejected", "cancelled", "failed"]);
  if (workflows.list().some((w) => w.guestId === id && !done.has(w.status)) || crm.listConversations().some((c) => c.guestId === id && c.status === "live")) {
    return res.status(409).json({ error: "A mission or call for this customer is still running: finish or cancel it first" });
  }
  await designer.deleteCustomer(id);
  res.json({ ok: true });
}));

app.post("/api/designer/scenarios", designerRoute(async (req, res) => res.status(201).json(await designer.saveScenario(null, req.body ?? {}, { by: req.identity ?? access.identity(req) }))));
app.put("/api/designer/scenarios/:scenarioId", designerRoute(async (req, res) => res.json(await designer.saveScenario(req.params.scenarioId, req.body ?? {}, { by: req.identity ?? access.identity(req) }))));
app.delete("/api/designer/scenarios/:scenarioId", designerRoute(async (req, res) => {
  await designer.deleteScenario(req.params.scenarioId);
  res.json({ ok: true });
}));

// Runs the saved version of a scenario as a mission; this app places its calls like any other mission's.
// A runbook run by hand carries its industry pack's sample alarm, as if the monitoring system had sent it.
const sampleAlarm = (scenario) => {
  const text = networkAlarms.sampleFor(scenario);
  return text ? { id: null, text, channel: "console", from: null } : null;
};
app.post("/api/designer/scenarios/:scenarioId/run", designerRoute(async (req, res) => {
  const scenario = designer.scenario(req.params.scenarioId);
  if (!scenario) return res.status(404).json({ error: "Scenario not found" });
  const guestId = scenario.subject.type === "guest" ? (scenario.subject.guestId ?? String(req.body?.guestId ?? "")) : null;
  const guest = guestId ? crm.get(guestId) : null;
  if (scenario.subject.type === "guest" && !guest) return res.status(400).json({ error: "Choose the guest this scenario is about" });
  // A process about a record (a client, an agreement, a vendor, a case): the one saved with it, else the one chosen.
  let record = null;
  if (scenario.subject.type === "record") {
    const recordId = String(scenario.subject.recordId ?? req.body?.recordId ?? "").slice(0, 60);
    if (!recordId) return res.status(400).json({ error: `Choose the ${sourcesFor(industry.active().id).find((s) => s.key === scenario.subject.source)?.noun[0] ?? "record"} this process is about` });
    record = await designerData.record(scenario.subject.source, recordId);
    if (!record) return res.status(404).json({ error: `${recordId} was not found in ${scenario.subject.source}` });
  }
  res.status(201).json(await asOperator(req, () => workflows.start("custom", { scenario, guest, record, trigger: "operator", alarm: sampleAlarm(scenario) })));
}));

// ---- the Designer's business data: Dynamics 365 lists, vendors and partners, ready-made processes and its AI ----
const VENDOR_PARAM = /^VND-[A-Z0-9]{2,12}$/;
app.get("/api/designer/data/sources", (_req, res) => res.json({ edition: industry.active().id, sources: sourcesFor(industry.active().id), operators: OPERATOR_TEXT, every: WATCH_EVERY, channels: EACH_CHANNELS }));
// A query as a Find step or a record trigger runs it (read only, like every GET): the rows that match, with their links
// in Dynamics 365. ?source=&filters=<JSON list>&sort=<field>&dir=asc|desc&limit=&force=1
app.get("/api/designer/data/query", errorRoute(async (req) => {
  let filters = [];
  try {
    filters = req.query.filters ? JSON.parse(String(req.query.filters).slice(0, 4000)) : [];
  } catch {
    throw Object.assign(new Error("The conditions could not be read"), { status: 400 });
  }
  const sort = req.query.sort ? { field: String(req.query.sort).slice(0, 40), dir: req.query.dir === "desc" ? "desc" : "asc" } : null;
  const r = await designerData.query({ source: String(req.query.source ?? ""), filters, sort, limit: req.query.limit }, { force: req.query.force === "1" });
  return { ...r, rows: r.rows.map(({ id, name, recipient, link, values }) => ({ id, name, recipient, link, values })) };
}));
app.get("/api/designer/data/values", errorRoute((req) => designerData.distinct(String(req.query.source ?? ""), String(req.query.field ?? ""))));
app.get("/api/designer/vendors", errorRoute((req) => vendorDirectory.page({ force: req.query.force === "1" })));
app.get("/api/designer/vendors/:vendorId/work-orders", errorRoute(async (req) => {
  if (!VENDOR_PARAM.test(req.params.vendorId) || !vendorDirectory.vendor(req.params.vendorId)) throw Object.assign(new Error("Vendor not found"), { status: 404 });
  return vendorDirectory.workOrders(req.params.vendorId, 12);
}));
// How a vendor step would rank the vendors for a job right now (read only). ?category=&service=&area=&strategy=&security=1&allDay=1
app.get("/api/designer/vendors/rank", errorRoute((req) => {
  const text = (v, max) => String(v ?? "").slice(0, max);
  const q = req.query;
  return vendorDirectory.rank({ category: text(q.category, 80), service: text(q.service, 80), area: text(q.area, 60).includes("{") ? "" : text(q.area, 60), strategy: text(q.strategy, 20) || "best", security: q.security === "1", allDay: q.allDay === "1" });
}));
app.get("/api/designer/templates", (_req, res) => res.json(templatesFor()));
// The AI studio: a process drafted from plain words or changed as asked, reviewed, and rehearsed on today's data.
// Nothing here is saved, sent or written: the person reviews the result in the editor and saves it.
app.post("/api/designer/scenarios/assist", aiRoute((req) => assistScenario({ scenario: req.body?.scenario, instruction: req.body?.instruction })));
const draftId = (s) => (SCENARIO_PARAM.test(String(s?.id ?? "")) ? s.id : "SC-000000");
app.post("/api/designer/scenarios/review", errorRoute(async (req) => {
  const draft = req.body?.scenario;
  if (!draft || !Array.isArray(draft.steps)) throw Object.assign(new Error("Open a scenario to review"), { status: 400 });
  // A draft that does not pass validation is still reviewed (its problems come first); the AI adds notes to a valid one.
  let checked = draft;
  let errors = [];
  try {
    checked = checkScenario(draft, draftId(draft)).scenario;
  } catch (error) {
    if (!error.errors) throw error;
    errors = error.errors;
  }
  return { ...(await reviewScenario(checked, { ai: !errors.length && req.body?.ai !== false })), errors };
}));
app.post("/api/designer/scenarios/simulate", errorRoute(async (req) => {
  const draft = req.body?.scenario;
  if (!draft || !Array.isArray(draft.steps)) throw Object.assign(new Error("Open a scenario to rehearse"), { status: 400 });
  const { scenario } = checkScenario(draft, draftId(draft));
  const id = (v) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 60) : null);
  return simulateScenario(scenario, { recordId: id(req.body?.recordId), guestId: id(req.body?.guestId), ai: req.body?.ai !== false });
}));
// Record triggers: where one stands, a look now (the matches start as the person who asked), and forgetting what it started.
const watchedScenario = (req) => {
  const s = designer.scenario(req.params.scenarioId);
  if (!s) throw Object.assign(new Error("Scenario not found"), { status: 404 });
  if (s.trigger?.type !== "record") throw Object.assign(new Error("This process does not start from Dynamics 365 records"), { status: 400 });
  return s;
};
app.get("/api/designer/scenarios/:scenarioId/watch", errorRoute((req) => designerWatch.status(watchedScenario(req))));
app.post("/api/designer/scenarios/:scenarioId/watch/check", errorRoute(async (req) => {
  const s = watchedScenario(req);
  const out = await designerWatch.check(s, { manual: true, start: (scenario, record) => asOperator(req, () => workflows.start("custom", { scenario, record, trigger: "operator" })) });
  return { ...out, status: designerWatch.status(s) };
}));
app.post("/api/designer/scenarios/:scenarioId/watch/reset", errorRoute(async (req) => {
  const s = watchedScenario(req);
  await designerWatch.reset(s.id);
  return designerWatch.status(s);
}));
// The Designer's test run (a simulation: nothing is sent or written) and its results per process.
app.use(designerV6Routes);

app.get("/api/guests", (_req, res) => res.json(crm.list()));

app.get("/api/conversations", (_req, res) => res.json(crm.listConversations()));

// A new hotel day (Doha date): the demo guests' bookings move to today, so arrivals and departures are always current.
// Conversations, recordings, missions and messages keep their history (missions left open are closed); the clock follows
// real time and the AI watch keeps its setting (it never starts calling people overnight).
let dayTurning = false;
async function newHotelDay({ reindex = true } = {}) {
  // The reservation ledger always reaches 30 days back and a month ahead (cheap when it already does).
  await reservations.ensure(hotelToday());
  if (dayTurning || crm.seededFor === hotelToday() || liveCalls.list().length) return false;
  dayTurning = true;
  try {
    console.log(`[day] ${hotelToday()}: the demo bookings move to today`);
    await crm.rollForward();
    await workflows.closeDay(hotelToday());
    await mailer.prune();
    await inbox.prune();
    await whatsapp.prune();
    await sms.prune();
    // Background missions' simulated calls are many: three days of them are kept.
    const simulatedBefore = new Date(Date.now() - 3 * 86_400_000).toISOString();
    await crm.pruneConversations((c) => c.transport === "simulated" && c.startedAt < simulatedBefore);
    await hotelClock.live();
    await designer.syncCustomers({ all: true }).catch((error) => console.error("[designer] customers could not be restored:", error.message));
    if (reindex) {
      cancelReindex();
      industry.forgetIndex();
      rebuildIndex(crm.list()).then(
        () => {
          console.log("Search index rebuilt for the new day.");
          afterIndexRebuild();
        },
        (error) => console.error("Search index rebuild failed:", error.message),
      );
    }
    return true;
  } finally {
    dayTurning = false;
  }
}

app.get("/api/conversations/:id", (req, res) => {
  const conversation = crm.getConversation(req.params.id);
  return conversation ? res.json(conversation) : res.status(404).json({ error: "Conversation not found" });
});

// The lobby avatar records its conversation in the browser and uploads it when it ends (the app records calls itself).
app.post(
  "/api/conversations/:id/recording",
  express.raw({ type: ["audio/webm", "audio/ogg"], limit: MAX_RECORDING_BYTES }),
  async (req, res) => {
    const { id } = req.params;
    if (!UUID.test(id) || !crm.getConversation(id)) return res.status(404).json({ error: "Conversation not found" });
    if (!Buffer.isBuffer(req.body) || req.body.length < 64) return res.status(400).json({ error: "Expected an audio/webm body" });
    const mimeType = req.is("audio/ogg") ? "audio/ogg" : "audio/webm";
    const startedAt = new Date(req.get("x-recording-started-at") ?? NaN);
    const durationSec = Number(req.get("x-recording-duration"));
    const file = `${id}.${mimeType === "audio/ogg" ? "ogg" : "webm"}`; // server-generated from a validated UUID
    await fs.writeFile(path.join(RECORDINGS_DIR, file), req.body);
    const updated = await crm.updateConversation(id, (c) => {
      const partner = c.conference?.partner?.joinedClock ? c.conference.partner.name : null;
      c.recording = {
        url: `/api/recordings/${file}`,
        mimeType,
        bytes: req.body.length,
        startedAt: Number.isNaN(startedAt.getTime()) ? c.connectedAt : startedAt.toISOString(),
        durationSec: Number.isFinite(durationSec) && durationSec >= 0 && durationSec < 7200 ? Math.round(durationSec * 10) / 10 : null,
        channels: partner ? `stereo: left = AI agent, right = guest and ${partner} (three-way call)` : "stereo: left = AI agent, right = guest",
      };
    });
    res.status(201).json(updated.recording);
  },
);

app.use("/api/recordings", express.static(RECORDINGS_DIR, { index: false, dotfiles: "deny", fallthrough: false }));

// ---- Documentation: the founder's guide film, kept on the app's file share (data/media: Azure Files in production) ----
// Too large for the image or the repository; streamed with byte ranges, so the player starts at once and seeks anywhere.
const MEDIA_DIR = path.join(import.meta.dirname, "..", "data", "media");
const MEDIA_FILE = /^[a-z0-9][a-z0-9-]{0,80}\.(mp4|webm)$/;
app.get("/api/docs/media", async (_req, res) => {
  const names = await fs.readdir(MEDIA_DIR).catch(() => []);
  const files = [];
  for (const name of names.filter((n) => MEDIA_FILE.test(n))) {
    const stat = await fs.stat(path.join(MEDIA_DIR, name)).catch(() => null);
    if (stat?.isFile()) files.push({ name, url: `/media/${name}`, bytes: stat.size });
  }
  res.set("Cache-Control", "no-cache").json({ files });
});
app.get("/media/:file", (req, res) => {
  if (!MEDIA_FILE.test(req.params.file)) return res.status(404).end();
  res.sendFile(req.params.file, { root: MEDIA_DIR, dotfiles: "deny", maxAge: "1d", headers: { "X-Content-Type-Options": "nosniff" } }, (error) => {
    if (error && !res.headersSent) res.status(error.code === "ENOENT" || error.statusCode === 404 ? 404 : (error.statusCode ?? 500)).end();
  });
});

// ---- hotel today: occupancy, arrivals, departures, waitlist and the hotel clock ----
app.get("/api/hotel", (_req, res) => res.json(hotelSnapshot()));

// ---- the reservation ledger: every booking in the hotel apart from the featured demo guests (/api/guests) ----
const DATE_PARAM = /^\d{4}-\d{2}-\d{2}$/;
const RESERVATION_ID = /^(R\d{6}|ATH-\d{6})$/;
const badQuery = (message) => Object.assign(new Error(message), { status: 400 });
app.get(
  "/api/reservations",
  errorRoute((req) => {
    const text = (name) => {
      const value = req.query[name];
      if (value === undefined || value === "") return undefined;
      if (typeof value !== "string") throw badQuery(`${name}: give one value`);
      return value;
    };
    const date = (name) => {
      const value = text(name);
      if (value !== undefined && (!DATE_PARAM.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`)))) throw badQuery(`${name} must be a date (YYYY-MM-DD)`);
      return value;
    };
    const whole = (name, fallback, max) => {
      const value = text(name) === undefined ? fallback : Number(text(name));
      if (!Number.isInteger(value) || value < 0 || value > max) throw badQuery(`${name} must be a whole number from 0 to ${max}`);
      return value;
    };
    const status = text("status");
    const roomType = text("roomType");
    const channel = text("channel");
    const sort = text("sort") ?? "checkIn";
    const search = text("search");
    if (status !== undefined && !RESERVATION_STATUSES.includes(status)) throw badQuery(`status must be one of ${RESERVATION_STATUSES.join(", ")}`);
    if (roomType !== undefined && !Object.hasOwn(ROOM_TYPES, roomType)) throw badQuery("Unknown room type");
    if (channel !== undefined && !Object.hasOwn(BOOKING_CHANNELS, channel)) throw badQuery(`channel must be one of ${Object.keys(BOOKING_CHANNELS).join(", ")}`);
    if (!Object.hasOwn(RESERVATION_SORTS, sort.replace(/^-/, ""))) throw badQuery(`sort must be one of ${Object.keys(RESERVATION_SORTS).join(", ")} (prefix - for descending)`);
    if (search !== undefined && search.length > 60) throw badQuery("search: up to 60 characters");
    const limit = whole("limit", 100, 200);
    if (limit < 1) throw badQuery("limit must be a whole number from 1 to 200");
    return reservations.list({ from: date("from"), to: date("to"), status, search: search?.trim() || undefined, roomType, channel, limit, offset: whole("offset", 0, 100_000), sort });
  }),
);
app.get("/api/reservations/stats", (_req, res) => res.json(reservations.stats(hotelToday(), hotelClock.minutes())));
app.get("/api/reservations/:id", (req, res) => {
  const found = RESERVATION_ID.test(req.params.id) ? reservations.get(req.params.id) : null;
  return found ? res.json(found) : res.status(404).json({ error: "Reservation not found" });
});

// ---- demo scenario library ----
/** Where a guest can start a scenario live right now: only the channels this app is answering on. */
function liveChannels() {
  const channels = [];
  if (config.hosted && inbound.status.listening && config.acs.callerId) channels.push({ key: "call", label: "Call", address: config.acs.callerId, note: `${AGENTS.concierge.name} answers the hotel's number` });
  const wa = whatsapp.view().status;
  if (wa.businessNumber && wa.listening && config.whatsapp.aiReplies !== "off") channels.push({ key: "whatsapp", label: "WhatsApp", address: wa.businessNumber, link: wa.chatLink, note: config.whatsapp.aiReplies === "known" ? "Replies to guests whose number is on file" : null });
  const text = sms.view().status;
  if (text.infobip?.listening && text.infobip.sender && config.sms.aiReplies !== "off") channels.push({ key: "sms", label: "SMS", address: text.infobip.sender, keyword: text.infobip.dedicated ? null : (text.infobip.setting?.keyword ?? null), note: config.sms.aiReplies === "known" ? "Replies to guests whose number is on file" : null });
  else if (text.listening && text.from && config.sms.aiReplies !== "off") channels.push({ key: "sms", label: "SMS", address: text.from, keyword: null, note: text.reaches ? `Reaches ${text.reaches}` : null });
  if (inbox.enabled && config.email.mailbox && inbox.status().state === "ready") channels.push({ key: "email", label: "Email", address: config.email.mailbox, note: "The mailbox is read every minute" });
  return channels;
}

app.get("/api/scenarios", (_req, res) => res.json({ ...scenarioView(), channels: liveChannels() }));

app.param("scenarioKey", (req, res, next, key) => (/^(designed:SC-[0-9A-F]{6}|[a-z0-9-]{2,40})$/.test(key) ? next() : res.status(404).json({ error: "Scenario not found" })));

// Back-office scenarios start their mission here; conversation scenarios are rehearsed by this app with an AI guest, or
// played by the presenter (they call the hotel, or the hotel calls them).
app.post("/api/scenarios/:scenarioKey/run", async (req, res) => {
  const key = req.params.scenarioKey;
  try {
    if (key.startsWith("designed:")) {
      const scenario = designer.scenario(key.slice("designed:".length));
      const view = scenarioView().scenarios.find((s) => s.id === key);
      if (!scenario || !view) return res.status(404).json({ error: "Scenario not found" });
      if (!view.ready) return res.status(409).json({ error: view.reason });
      return res.status(201).json(await asOperator(req, () => workflows.start("custom", { scenario, guest: view.guestId ? crm.get(view.guestId) : null, trigger: "operator", alarm: sampleAlarm(scenario) })));
    }
    // QNBN's showcase: a client's message reaches the service desk (the rest is live), or an employee's request is
    // handed to the AI Orchestrator's page to send.
    const story = showcaseRun(key);
    if (story?.kind === "desk") {
      const record = crm.get(story.key);
      if (!record) return res.status(409).json({ error: "This client's representative is not in the CRM" });
      const message = await sms.handsetMessage(record, story.text);
      return res.status(201).json({ desk: true, messageId: message.id, from: record.fullName, organisation: record.company, text: story.text });
    }
    if (story?.kind === "orchestrator") return res.status(201).json({ orchestrator: true, request: story.request });
    res.status(201).json(await asOperator(req, () => runMission(key)));
  } catch (error) {
    if (!error.status) throw error;
    res.status(error.status).json({ error: error.message, ...refusal(error) });
  }
});

// A conversation scenario rehearsed with an AI guest: the call runs in this app; consoles follow it.
app.post("/api/scenarios/:scenarioKey/rehearse", (req, res) => {
  try {
    res.status(201).json(rehearseScenario(req.params.scenarioKey));
  } catch (error) {
    if (!error.status) throw error;
    res.status(error.status).json({ error: error.message });
  }
});

// ---- The Showcase (the demo booth): stories by who starts them, run live in one click and followed until done ----
const RUN_ID = /^BR-[0-9A-F]{6}$/;
app.get("/api/booth", (req, res) => res.json(booth.view(req.identity ?? access.identity(req))));
app.get("/api/booth/runs/:runId", (req, res) => {
  const run = RUN_ID.test(req.params.runId) ? booth.get(req.params.runId) : null;
  return run ? res.json(run) : res.status(404).json({ error: "Run not found" });
});
app.post("/api/booth/stories/:storyId/run", errorRoute((req) => booth.run(String(req.params.storyId).slice(0, 60), req.identity ?? access.identity(req))));
app.post("/api/booth/reset", errorRoute((req) => booth.reset(req.identity ?? access.identity(req))));

app.post("/api/clock", async (req, res) => {
  const { action, minutes, time, enabled } = req.body ?? {};
  if (action === "advance" && Number.isInteger(minutes) && Math.abs(minutes) <= 24 * 60) return res.json(await hotelClock.advance(minutes));
  if (action === "set" && parseTime(time) != null) return res.json(await hotelClock.set(parseTime(time)));
  if (action === "live") return res.json(await hotelClock.live());
  if (action === "reset") return res.json(await hotelClock.reset());
  if (action === "autopilot" && typeof enabled === "boolean") return res.json(await hotelClock.setAutopilot(enabled));
  res.status(400).json({ error: "action must be advance {minutes}, set {time HH:MM}, live, reset or autopilot {enabled}" });
});

// ---- multi-agent workflows ----
const WORKFLOW_ID = /^WF-[0-9A-F]{6}$/;
const CALL_ID = /^C-[0-9A-F]{6}$/;

app.get("/api/workflows", (_req, res) => res.json(workflows.list()));

// Missions started from the operations center or the dashboard (guest-facing ones otherwise come from the concierge's tools or the AI watch).
app.post("/api/workflows", async (req, res) => {
  try {
    const started = await startFromConsole(req, req.body ?? {});
    res.status(started.status ?? 201).json(started.body);
  } catch (error) {
    if (!error.status) throw error;
    res.status(error.status).json({ error: error.message, ...refusal(error) });
  }
});

/** A mission a person starts from the console, checked; the lead agent's job rules apply as it starts. */
async function startFromConsole(req, body) {
  const start = (type, input) => asOperator(req, () => workflows.start(type, input)).then((w) => ({ body: w }));
  const refuse = (error) => ({ status: 400, body: { error } });
  if (body.type === "staff_cover") return start("staff_cover", { reason: String(body.reason ?? shiftDefaults().reason).slice(0, 200) });
  if (body.type === "waitlist_offer") {
    if (!waitlist().some((e) => e.id === body.entryId)) return refuse("Unknown waitlist entry");
    return start("waitlist_offer", { entryId: body.entryId, trigger: "operator" });
  }
  if (body.type === "late_arrival" || body.type === "late_checkout") {
    const guest = crm.get(String(body.guestId ?? ""));
    const today = hotelToday();
    const ok = body.type === "late_arrival" ? guest?.booking.checkIn === today && guest.booking.status === "Reserved" : guest?.booking.checkOut === today && guest.booking.status === "CheckedIn";
    if (!ok) return refuse(body.type === "late_arrival" ? "Choose a guest arriving today who has not checked in" : "Choose a guest checking out today who is still in house");
    return start(body.type, { guest, trigger: "operator" });
  }
  if (body.type === "guest_request") {
    const guest = crm.get(String(body.guestId ?? ""));
    if (!guest || guest.booking.status === "CheckedOut") return refuse("Choose a guest who is staying or arriving");
    const details = String(body.request ?? "").trim().slice(0, 300);
    if (!details) return refuse("Say what the guest asked for");
    return start("guest_request", { guest, request: { details, category: "other", when: null, at: null, location: null, urgency: "normal" }, trigger: "operator" });
  }
  if (body.type !== "room_issue") return refuse("type must be room_issue, guest_request, staff_cover, late_arrival, late_checkout or waitlist_offer");
  const guest = crm.get(String(body.guestId ?? ""));
  if (!guest?.booking.roomNumber) return refuse("Choose an in-house guest with a room number");
  const category = body.category === "wifi" || Object.hasOwn(ISSUE_TYPES, body.category ?? "") ? body.category : null;
  const description = String(body.description ?? "").trim().slice(0, 300);
  if (!category || !description) return refuse("category and description are required");
  const issue = { category, description, urgency: body.urgency === "urgent" ? "urgent" : "normal" };
  return start(category === "wifi" ? "it_incident" : "maintenance", { guest, issue });
}

app.param("workflowId", (req, res, next, id) => (WORKFLOW_ID.test(id) && workflows.get(id) ? next() : res.status(404).json({ error: "Workflow not found" })));

// Places a mission's queued call now (the app also places them by itself when auto hand-off is on).
app.post("/api/workflows/:workflowId/calls/:callId/start", async (req, res) => {
  const { workflowId, callId } = req.params;
  if (!CALL_ID.test(callId) || !workflows.get(workflowId).calls.some((c) => c.id === callId)) return res.status(404).json({ error: "Call not found" });
  try {
    res.status(201).json(await startMissionCall(workflowId, callId, { byPerson: req.identity?.name ?? "a person" }));
  } catch (error) {
    if (!error.status) throw error;
    res.status(error.status).json({ error: error.message });
  }
});

const transition = (action) => async (req, res) => {
  const workflow = await action(req.params.workflowId, req.body ?? {});
  return workflow ? res.json(workflow) : res.status(409).json({ error: "That step is not available for this workflow right now." });
};
app.post("/api/workflows/:workflowId/actions/:action", async (req, res) => {
  const { workflowId, action } = req.params;
  if (!/^[a-z_]{2,24}$/.test(action)) return res.status(404).json({ error: "Unknown action" });
  try {
    res.json(await decideMission(req.identity, workflowId, action, { comment: req.body?.comment, via: "app" }));
  } catch (error) {
    if (!error.status) throw error;
    res.status(error.status).json({ error: error.message, ...refusal(error) });
  }
});
app.post("/api/workflows/:workflowId/retry", transition((id) => workflows.retry(id)));
app.post("/api/workflows/:workflowId/cancel", transition((id) => workflows.cancel(id)));

// ---- calls: this app places, answers and records every call; consoles start, follow and end them ----
app.get("/api/calls", (_req, res) => res.json({ settings: callSettings.view(), live: liveCalls.list() }));

app.post("/api/calls/settings", async (req, res) => {
  const { mode, auto } = req.body ?? {};
  if ((mode !== undefined && !["ai", "phone"].includes(mode)) || (auto !== undefined && typeof auto !== "boolean")) return res.status(400).json({ error: 'mode must be "ai" or "phone"; auto true or false' });
  res.json(await callSettings.update({ mode, auto }));
});

// The concierge calls a guest (the studio's Call button).
app.post("/api/calls", (req, res) => {
  const guestId = String(req.body?.guestId ?? "");
  const purpose = String(req.body?.purpose ?? "");
  if (!crm.get(guestId) || !Object.hasOwn(PURPOSES, purpose) || ["concierge", "agent_call", "inbound"].includes(purpose)) return res.status(400).json({ error: "Unknown guest or purpose" });
  try {
    res.status(201).json(callGuest({ guestId, purpose }));
  } catch (error) {
    if (!error.status) throw error;
    res.status(error.status).json({ error: error.message });
  }
});

app.post("/api/calls/:conversationId/hangup", async (req, res) => {
  const id = req.params.conversationId;
  if (!UUID.test(id) || !(await liveCalls.hangUp(id, "ended by an operator"))) return res.status(404).json({ error: "No such call in progress" });
  res.status(204).end();
});

// ---- email module ----
app.get("/api/emails", (_req, res) => res.json(mailer.list().map(({ html, text, ...summary }) => summary)));
app.get("/api/mail/quota", (_req, res) => res.json(mailer.quota()));

// ---- the hotel mailbox's inbox: emails the agents read and act on ----
app.get("/api/inbox", (_req, res) => res.json(inbox.view()));
app.post("/api/inbox/check", (_req, res) => res.json(inbox.checkNow()));
// An administrator's test: a received email from a guest's own address appears in the hotel mailbox (subject [Test]).
app.post(
  "/api/inbox/guest-test",
  errorRoute((req) => inbox.sendGuestTest({ guestId: String(req.body?.guestId ?? ""), subject: typeof req.body?.subject === "string" ? req.body.subject : "", text: typeof req.body?.text === "string" ? req.body.text : "", by: operatorOf(req).name })),
);
app.get("/api/inbox/:inboundId", (req, res) => {
  const message = /^IN-[0-9a-f]{8}$/.test(req.params.inboundId) ? inbox.get(req.params.inboundId) : null;
  return message ? res.json(message) : res.status(404).json({ error: "Email not found" });
});
// Test emails in Microsoft Graph's message shape, through the same pipeline: a copy that is not hosted, or INBOX_TEST=on.
app.post(INBOX_TEST, errorRoute(async (req) => {
  if (!inboxTests) throw Object.assign(new Error("Not found"), { status: 404 });
  const m = req.body ?? {};
  const text = (value, max) => (typeof value === "string" ? value.slice(0, max) : undefined);
  const subject = text(m.subject, 300)?.trim();
  const content = text(m.body?.content, 50_000);
  if (!subject || !content?.trim()) throw Object.assign(new Error("A test email needs subject and body.content (the Graph message shape)"), { status: 400 });
  const attachments = Array.isArray(m.attachments) ? m.attachments.slice(0, 3) : [];
  if (attachments.some((a) => typeof a?.contentBytes !== "string" || a.contentBytes.length > 5_600_000)) throw Object.assign(new Error("Each attachment needs contentBytes (base64, up to 4 MB)"), { status: 400 });
  return inbox.test({
    subject,
    from: { emailAddress: { name: text(m.from?.emailAddress?.name, 120), address: text(m.from?.emailAddress?.address, 254) } },
    body: { contentType: m.body?.contentType === "html" ? "html" : "text", content },
    attachments: attachments.map((a) => ({ name: text(a.name, 120) ?? "attachment", contentType: text(a.contentType, 80) ?? null, contentBytes: a.contentBytes })),
  });
}));

// ---- WhatsApp (ACS Advanced Messaging) ----
app.get("/api/whatsapp", (_req, res) => res.json(whatsapp.view()));

app.post("/api/whatsapp/settings", async (req, res) => {
  try {
    res.json(await whatsapp.updateSettings(req.body ?? {}));
  } catch (error) {
    if (!error.status) throw error;
    res.status(error.status).json({ error: error.message });
  }
});
// The hotel's Infobip number forwards incoming WhatsApp messages to this app (set up again by an administrator).
app.post(
  "/api/whatsapp/forwarding",
  errorRoute(async () => {
    await whatsapp.ensureForwarding({ force: true });
    return whatsapp.view();
  }),
);
// Meta's approval (through Infobip) of the hotel's own template, for updates outside the 24-hour window.
app.post("/api/whatsapp/template-request", errorRoute(() => whatsapp.requestTemplate()));
app.post("/api/whatsapp/check", errorRoute(() => whatsapp.refresh()));

// A colleague replies by hand from the app; only to numbers the hotel knows or that wrote to it.
app.post("/api/whatsapp/messages", async (req, res) => {
  const to = toE164(req.body?.to);
  const text = String(req.body?.text ?? "").trim().slice(0, 1000);
  if (!to || !text) return res.status(400).json({ error: "A WhatsApp number and a message are required" });
  const { guests, contacts } = peopleWith(to);
  if (!guests.length && !contacts.length && !whatsapp.windowOpen(to)) return res.status(400).json({ error: "That number is not a guest or contact of the hotel" });
  const owner = ownerOfPhone(to).guest;
  const name = owner ? fullName(owner) : guests.length === 0 && contacts.length === 1 ? contacts[0].name : null;
  const message = await whatsapp.send({ to, text, kind: "manual", author: "operator", name });
  whatsappConcierge.operatorReplied(message).catch(() => {});
  res.status(201).json(message);
});

// ---- SMS (ACS SMS) ----
app.get("/api/sms", (_req, res) => res.json(sms.view()));

app.post("/api/sms/settings", async (req, res) => res.json(await sms.updateSettings(req.body ?? {})));
// The hotel's dedicated Infobip number forwards incoming texts to this app (set up again by an administrator).
app.post("/api/sms/forwarding", errorRoute(() => sms.ensureForwarding()));

// A colleague replies by hand: to the demo handset, or by real text to numbers the hotel knows or that texted it.
app.post("/api/sms/messages", async (req, res) => {
  const text = String(req.body?.text ?? "").trim().slice(0, 640);
  const guest = typeof req.body?.handset === "string" ? crm.get(req.body.handset) : null;
  const to = guest ? toE164(guest.phone) : toE164(req.body?.to);
  if (!text || (!to && !guest)) return res.status(400).json({ error: "A mobile number and a message are required" });
  const { guests, contacts } = guest ? { guests: [guest], contacts: [] } : peopleWith(to);
  if (!guests.length && !contacts.length && !sms.hasWritten(to)) return res.status(400).json({ error: "That number is not a guest or contact of the hotel" });
  const owner = guest ?? ownerOfPhone(to).guest;
  const name = owner ? fullName(owner) : guests.length === 0 && contacts.length === 1 ? contacts[0].name : null;
  const message = await sms.send({ to, text, kind: "manual", author: "operator", name, handset: guest?.id ?? null });
  smsConcierge.operatorReplied(message).catch(() => {});
  res.status(201).json(message);
});

// The demo handset: the presenter texts the hotel as a guest from the console; the AI answers it like a real text.
app.post("/api/sms/handset", async (req, res) => {
  const guest = crm.get(String(req.body?.guestId ?? ""));
  const text = String(req.body?.text ?? "").trim().slice(0, 640);
  if (!guest || !text) return res.status(400).json({ error: "Choose a guest and write a message" });
  res.status(201).json(await sms.handsetMessage(guest, text));
});
app.get("/api/emails/:emailId", (req, res) => {
  const email = /^M-[0-9a-f]{8}$/.test(req.params.emailId) ? mailer.get(req.params.emailId) : null;
  return email ? res.json(email) : res.status(404).json({ error: "Email not found" });
});

// ---- facility twin: IoT telemetry, the AI's detections, the AI analyst's briefing and acting on a detection ----
app.get("/api/facility", (_req, res) => res.json(facility.view(true)));

app.post("/api/facility/briefing", async (_req, res) => {
  try {
    res.json(await facility.briefing());
  } catch (error) {
    console.error("[facility] briefing failed:", error.message);
    res.status(error.status ?? 502).json({ error: error.status ? error.message : "The AI analyst could not be reached; try again" });
  }
});

app.post("/api/facility/insights/:insightId/act", async (req, res) => {
  if (!/^[a-z0-9-]{1,40}$/.test(req.params.insightId)) return res.status(404).json({ error: "Detection not found" });
  try {
    const { workflow, existing } = await asOperator(req, () => facility.act(req.params.insightId));
    res.status(existing ? 200 : 201).json(workflow);
  } catch (error) {
    if (!error.status) throw error;
    res.status(error.status).json({ error: error.message, ...refusal(error) });
  }
});

// ---- Microsoft Fabric: what the app streams to the Eventhouse, and the history it reads back ----
const fabricRoute = (handler) => async (req, res) => {
  if (!fabric.enabled) return res.status(404).json({ error: "Microsoft Fabric is not configured" });
  try {
    res.json(await handler(req));
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    console.error("[fabric] query failed:", error.message);
    res.status(502).json({ error: "Microsoft Fabric could not be reached; try again" });
  }
};
app.get("/api/fabric", async (_req, res) => res.json(await fabricInsights.status()));
app.get("/api/dynamics", (_req, res) => res.json(dynamics.status()));
// How the data flows: Dynamics 365 (system of record) ↔ the agents → Fabric Eventhouse, and Link to Microsoft Fabric.
app.get("/api/dataflow", async (_req, res) => {
  try {
    res.json(await dataflow());
  } catch (error) {
    console.error("[dataflow]", error.message);
    res.status(500).json({ error: "The data flow could not be read" });
  }
});

// ---- CRM: Dynamics 365 (Dataverse) read live for the console's CRM pages; a validation error says what was wrong ----
const crmRoute = (handler) => async (req, res) => {
  try {
    res.json(await handler(req));
  } catch (error) {
    if (error.expose) return res.status(error.status).json({ error: error.message });
    console.warn(`[crm] ${req.path}: ${error.message}`);
    res.status(502).json({ error: `Dynamics 365 could not answer right now: ${String(error.message).replace(/\s+/g, " ").slice(0, 200)}` });
  }
};
app.get("/api/crm/overview", crmRoute((req) => crmOverview({ fresh: req.query.fresh === "1" })));
app.get("/api/crm/bookings", crmRoute((req) => crmBookings(req.query)));
app.get("/api/crm/customers/:ref", crmRoute((req) => crmCustomer(req.params.ref, { fresh: req.query.fresh === "1" })));
app.get("/api/crm/cases", crmRoute((req) => crmCases(req.query)));
app.get("/api/crm/pipeline", crmRoute((req) => crmPipeline(req.query)));
app.get("/api/crm/knowledge", crmRoute((req) => crmKnowledge(req.query)));
app.get("/api/crm/activities", crmRoute((req) => crmActivities(req.query)));
// Designer → Customers: every guest in the CRM (Dynamics 365, else the reservation ledger), by name, a page at a time.
app.get("/api/designer/customers/crm", crmRoute((req) => customerDirectory(req.query)));

// Fabric and Dynamics 365 insights: the measured business case, 90-day KQL analytics, questions in plain words answered
// with KQL the AI writes (read-only), and Copilot's brief on a customer's Dataverse records.
const insightRoute = (handler) => async (req, res) => {
  try {
    res.json(await handler(req));
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    console.error("[insights]", error.message);
    res.status(502).json({ error: startError("The insight could not be prepared", error) });
  }
};
app.get("/api/business-case", insightRoute(() => businessCase()));
// Why this alongside Microsoft 365 Copilot and Copilot Studio, with live proof from this deployment.
app.get("/api/value-proposition", (_req, res) => res.json(valueProposition()));
app.get("/api/fabric/analytics", insightRoute(() => fabricAnalytics()));
app.post("/api/fabric/ask", insightRoute((req) => askFabric(req.body?.question)));
app.get("/api/crm/customers/:ref/insight", insightRoute((req) => customerInsight(req.params.ref)));

// ---- Ask {brand}: the AI assistant over Azure AI Search, Fabric, Dynamics 365 and the app's live data (read-only) ----
app.get(ASSISTANT, (_req, res) => res.json(assistantStatus()));
// ?stream=1 sends each step as it starts and finishes (one JSON object per line), then the answer.
app.post(`${ASSISTANT}/chat`, async (req, res) => {
  try {
    assistantInput(req.body);
  } catch (error) {
    return res.status(error.status ?? 400).json({ error: error.message });
  }
  const stream = req.query.stream === "1";
  const abort = new AbortController();
  res.on("close", () => res.writableFinished || abort.abort());
  const send = (event) => res.writableEnded || res.write(`${JSON.stringify(event)}\n`);
  if (stream) {
    res.status(200).set({ "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" });
    res.flushHeaders();
  }
  try {
    const asker = req.identity ?? access.identity(req);
    const result = await assistantChat(req.body, { signal: abort.signal, onEvent: stream ? send : null, contactDetails: access.mayContact(asker), can: (permission) => access.check(asker, permission).ok, identity: asker });
    if (!stream) return res.json(result);
    send({ type: "result", result });
  } catch (error) {
    const code = error.status ?? (signInExpired(error) ? 503 : 502);
    if (!error.status) console.error("[assistant]", error.message);
    const message = error.status ? error.message : startError("The assistant could not answer", error);
    if (!stream) return res.status(code).json({ error: message });
    send({ type: "error", status: code, error: message });
  }
  res.end();
});

// ---- The AI Orchestrator: ask anything, then get it done with agents, people and partners (RBAC on every step) ----
const ORCHESTRATOR = "/api/orchestrator";
const THREAD_ID = /^TH-[0-9A-F]{6}$/;
const whoIs = (req) => req.identity ?? access.identity(req);
app.get(ORCHESTRATOR, (req, res) => res.json(orchestrator.status(whoIs(req))));
app.get(`${ORCHESTRATOR}/mentions`, (_req, res) => res.json({ items: mentionables() }));
// The situation brief a new conversation opens on: the live picture and what needs attention (read only, no model).
// The brief puts the decisions the Decision Room prepared first: a person decides them.
app.get(`${ORCHESTRATOR}/briefing`, errorRoute((req) => orchestrator.briefing(whoIs(req), { decisions: decisionRoom.waiting() })));
app.param("threadId", (req, res, next, id) => (THREAD_ID.test(id) ? next() : res.status(404).json({ error: "Conversation not found" })));
app.post(`${ORCHESTRATOR}/threads`, errorRoute((req) => orchestrator.create(whoIs(req))));
app.get(`${ORCHESTRATOR}/threads/:threadId`, errorRoute((req) => orchestrator.get(req.params.threadId, whoIs(req))));
app.delete(
  `${ORCHESTRATOR}/threads/:threadId`,
  errorRoute(async (req) => {
    await orchestrator.remove(req.params.threadId, whoIs(req));
    return { ok: true };
  }),
);
// One turn. ?stream=1 sends the tool steps, the brief and the plan as they happen (one JSON object per line), then the thread.
app.post(`${ORCHESTRATOR}/threads/:threadId/messages`, async (req, res) => {
  const stream = req.query.stream === "1";
  const abort = new AbortController();
  res.on("close", () => res.writableFinished || abort.abort());
  const send = (event) => res.writableEnded || res.write(`${JSON.stringify(event)}\n`);
  if (stream) {
    res.status(200).set({ "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" });
    res.flushHeaders();
  }
  try {
    const thread = await orchestrator.say(req.params.threadId, whoIs(req), req.body ?? {}, { signal: abort.signal, onEvent: stream ? send : null });
    if (!stream) return res.json(thread);
    send({ type: "result", result: thread });
  } catch (error) {
    const code = error.status ?? 502;
    if (!stream) return res.status(code).json({ error: error.message });
    send({ type: "error", status: code, error: error.message });
  }
  res.end();
});
app.post(`${ORCHESTRATOR}/threads/:threadId/confirm`, errorRoute((req) => orchestrator.confirm(req.params.threadId, whoIs(req), { version: req.body?.version })));
app.post(`${ORCHESTRATOR}/threads/:threadId/cancel`, errorRoute((req) => orchestrator.cancel(req.params.threadId, whoIs(req))));
app.post(`${ORCHESTRATOR}/threads/:threadId/save`, errorRoute((req) => orchestrator.saveAsProcess(req.params.threadId, whoIs(req), req.body ?? {})));

// ---- Live architecture: every resource the agents run on, how they connect and what each is doing now ----
const estateNow = () => {
  estate.consoles = eventSockets.clients.size;
  estate.kiosks = kioskCalls.size;
};
app.get("/api/estate", (_req, res) => {
  estateNow();
  res.json(estate.view());
});
app.get("/api/estate/live", (_req, res) => {
  estateNow();
  res.json(estate.live());
});
// What Azure reports for every resource (state, Resource Health, metrics, alert rules, fired alerts), read with the
// app's managed identity.
app.get("/api/estate/azure", (_req, res) => {
  res.json({ summary: cloudHealth.summary(), resources: Object.fromEntries(Object.keys(RESOURCE_KEYS).map((k) => [k, cloudHealth.resource(k)])), nodes: NODE_RESOURCES });
});
// The Trust center: identity and access, Responsible AI controls, data residency, models and the audit trail.
app.get("/api/governance", (req, res) => {
  estateNow();
  res.json(governanceView(req));
});

// ---- Access management: people from Microsoft Entra ID and their roles, the AI agents' permissions, the audit trail ----
const accessRoute = (handler) => async (req, res) => {
  try {
    res.json(await handler(req, req.identity ?? access.identity(req)));
  } catch (error) {
    if (!error.status) throw error;
    res.status(error.status).json({ error: error.message, errors: error.errors ?? null, ...refusal(error) });
  }
};

// One agent's picture: an upload, a built-in portrait or a face from the gallery (Admin › Agents' pictures, the Agent Studio).
app.put(
  "/api/admin/branding/agents/:agentKey",
  accessRoute(async (req, identity) => {
    const saved = await branding.setAgentPhoto(req.params.agentKey, req.body?.photo ?? "");
    access.audit(identity, { category: "agent", action: "Gave an agent a picture", target: AGENTS[req.params.agentKey]?.name ?? req.params.agentKey, detail: String(req.body?.photo ?? "") || "its own portrait" });
    return saved;
  }),
);
const ROLE_ID = /^(CR-[0-9A-F]{6}|[a-z][a-z-]{1,30})$/;
const ASSIGNMENT_ID = /^RA-[0-9A-F]{6}$/;
const REQUEST_ID = /^AR-[0-9A-F]{6}$/;
const RANK = { deny: 0, ask: 1, allow: 2 };
// Reading who may do what needs one of Access management's permissions; anyone may read their own access.
const mayRead = (identity) => {
  if (["view.access", "access.manage", "access.agents"].some((p) => access.check(identity, p).ok)) return;
  throw Object.assign(new Error(access.check(identity, "view.access").message), { status: 403 });
};
const modeText = (v, op) => `${MODE_LABEL[v.mode]}${v.limit != null ? ` up to ${limitText(op, v.limit)}` : ""}`;
// Why a person elevated or restricted an agent: kept with the change in the audit trail.
const reasonOf = (body) => String(body?.reason ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
app.get("/api/access/me", async (req, res) => {
  // A signed-in person's groups and profile from Microsoft Entra ID first (roles assigned to a group, their job title).
  await people.ensure(access.identity(req)).catch(() => {});
  res.set("Cache-Control", "no-store").json(access.me(access.identity(req)));
});
// The signed-in person's own photo from Microsoft Entra ID (the account menu): theirs, also while previewing a colleague.
app.get("/api/access/me/photo", async (req, res) => {
  const real = access.identity({ get: (name) => (name.toLowerCase() === "x-view-as" ? undefined : req.get(name)) });
  const photo = real.kind === "signed-in" && real.id ? await people.photo(real.id) : null;
  if (!photo) return res.status(404).set("Cache-Control", "private, max-age=600").end();
  res.set({ "Content-Type": photo.contentType, "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" }).send(photo.buffer);
});
// A colleague's photo from Microsoft Entra ID (escalation ladders, approvers, people pickers), by their object ID: for
// anyone with a role (any API read needs one), as Teams and Outlook show it to everyone in the organisation.
const PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);
app.get("/api/people/:id/photo", async (req, res) => {
  const id = String(req.params.id ?? "").toLowerCase();
  const photo = GUID.test(id) ? await people.photo(id).catch(() => null) : null;
  if (!photo || !PHOTO_TYPES.has(String(photo.contentType).toLowerCase())) return res.status(404).set("Cache-Control", "private, max-age=600").end();
  res.set({ "Content-Type": photo.contentType, "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" }).send(photo.buffer);
});
// Who the presenter can view the app as: always available to the presenter while sign-in is off.
app.get(
  "/api/access/people",
  accessRoute((req, identity) => {
    if (identity.kind === "signed-in" || identity.kind === "anonymous") mayRead(identity);
    return access.people();
  }),
);
app.get(
  "/api/access",
  accessRoute((req, identity) => {
    mayRead(identity);
    return { ...access.view(), agents: agentAccess.view(), approvers: approvers.view(), me: access.me(identity) };
  }),
);
app.get(
  "/api/access/principals/:type/:principalId",
  accessRoute((req, identity) => {
    mayRead(identity);
    const { type, principalId } = req.params;
    const found = ["user", "group"].includes(type) && (GUID.test(principalId) || principalId === "presenter") ? access.principal(type, principalId) : null;
    if (!found) throw Object.assign(new Error("Not in the directory"), { status: 404 });
    return found;
  }),
);
// View as: the demo's presenter while sign-in is off; with sign-in, a person who manages access previews a colleague
// (the console then sends x-view-as, and every change is authorised with that colleague's roles).
app.post(
  "/api/access/view-as",
  accessRoute((req) => {
    const presenter = access.identity({ get: (name) => (name.toLowerCase() === "x-view-as" ? undefined : req.get(name)) });
    if (!access.mayViewAs(presenter)) throw Object.assign(new Error(presenter.kind === "signed-in" ? "View as needs the Access management permission" : "View as is not available for this identity"), { status: 403 });
    const id = req.body?.userId ?? null;
    const user = id === null ? null : GUID.test(String(id)) ? directory.user(id) : null;
    if (id !== null && !user) throw Object.assign(new Error("Choose a user from the directory"), { status: 400 });
    const viewed = user && user.id !== presenter.id ? { kind: "view-as", id: user.id, name: user.displayName, upn: user.userPrincipalName, jobTitle: user.jobTitle, user, presenter: { id: presenter.id, name: presenter.name } } : presenter;
    const me = access.me(viewed);
    access.audit(presenter, { category: "view-as", action: viewed.kind === "view-as" ? "Started viewing the app as" : "Stopped viewing as someone else", target: viewed.kind === "view-as" ? viewed.name : "", detail: viewed.kind === "view-as" ? `${me.roles.map((r) => r.name).join(", ") || "no roles"} · ${me.permissions.length} permissions` : "" });
    return me;
  }),
);
app.post(
  "/api/access/directory/sync",
  accessRoute(async (req, identity) => {
    const status = await directory.sync(identity.name, { fresh: req.body?.fresh === true });
    access.audit(identity, { category: "directory", action: status.lastAttempt?.ok ? "Synced the directory from Microsoft Entra ID" : "Directory sync could not read Microsoft Graph", target: `${status.users} users · ${status.groups} groups`, detail: status.lastAttempt?.message ?? "" });
    return status;
  }),
);
app.post("/api/access/roles", accessRoute((req, identity) => access.createRole(req.body ?? {}, identity)));
app.put(
  "/api/access/roles/:roleId",
  accessRoute((req, identity) => {
    if (!ROLE_ID.test(req.params.roleId)) throw Object.assign(new Error("Role not found"), { status: 404 });
    return access.updateRole(req.params.roleId, req.body ?? {}, identity);
  }),
);
app.delete(
  "/api/access/roles/:roleId",
  accessRoute(async (req, identity) => {
    if (!ROLE_ID.test(req.params.roleId)) throw Object.assign(new Error("Role not found"), { status: 404 });
    await access.deleteRole(req.params.roleId, identity);
    return { ok: true };
  }),
);
app.post("/api/access/assignments", accessRoute((req, identity) => access.assign(req.body ?? {}, identity)));
app.delete(
  "/api/access/assignments/:assignmentId",
  accessRoute(async (req, identity) => {
    if (!ASSIGNMENT_ID.test(req.params.assignmentId)) throw Object.assign(new Error("Assignment not found"), { status: 404 });
    await access.unassign(req.params.assignmentId, identity);
    return { ok: true };
  }),
);
app.get(
  "/api/access/agents",
  accessRoute((req, identity) => {
    mayRead(identity);
    return agentAccess.view();
  }),
);
app.put(
  "/api/access/agents/:agentKey",
  accessRoute(async (req, identity) => {
    const key = req.params.agentKey;
    const reason = reasonOf(req.body);
    const { profile, changes } = await agentAccess.setPermissions(key, req.body ?? {}, identity.name);
    for (const c of changes) {
      const what = c.op === "autonomy" ? "autonomy level" : OPERATION[c.op].label;
      const action = c.op === "autonomy" ? "Changed an agent's autonomy" : c.to.mode !== c.from.mode ? (RANK[c.to.mode] > RANK[c.from.mode] ? "Elevated an agent's permission" : "Restricted an agent's permission") : "Changed an agent's limit";
      const change = c.op === "autonomy" ? `${AUTONOMY_LEVELS[c.from].label} → ${AUTONOMY_LEVELS[c.to].label}` : `${modeText(c.from, c.op)} → ${modeText(c.to, c.op)}`;
      access.audit(identity, { category: "agent", action, target: `${AGENTS[key].name} · ${what}`, detail: reason ? `${change} · “${reason}”` : change });
    }
    return profile;
  }),
);
app.post(
  "/api/access/agents/:agentKey/reset",
  accessRoute(async (req, identity) => {
    const key = req.params.agentKey;
    const { profile, changed } = await agentAccess.reset(key);
    const reason = reasonOf(req.body);
    if (changed) access.audit(identity, { category: "agent", action: "Reset an agent's permissions to its defaults", target: AGENTS[key].name, detail: reason ? `“${reason}”` : "" });
    return profile;
  }),
);
app.post(
  "/api/access/requests/:requestId/:verdict",
  accessRoute(async (req, identity) => {
    const { requestId, verdict } = req.params;
    if (!REQUEST_ID.test(requestId) || !["approve", "deny"].includes(verdict)) throw Object.assign(new Error("Request not found"), { status: 404 });
    const comment = String(req.body?.comment ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 300) || null;
    return decideAgentRequest(identity, requestId, verdict === "approve", { via: "app", comment });
  }),
);
// Designated approvers: who decides each kind of approval the AI agents ask for (rate changes, discounts, purchases...).
app.get(
  "/api/approvers",
  accessRoute((req, identity) => {
    mayRead(identity);
    return approvers.view();
  }),
);
app.put(
  "/api/approvers",
  accessRoute(async (req, identity) => {
    const { view, changes } = await approvers.update(req.body ?? {}, identity.name);
    for (const c of changes) access.audit(identity, { category: "approvers", action: "Changed the designated approvers", target: c.label, detail: `${c.from} → ${c.to}` });
    return view;
  }),
);
// Room rates: tonight's rate per room type, the changes made (who asked, who approved) and those waiting for approval.
app.get("/api/rates", (_req, res) => res.json({ ...rates.board(pendingRateChanges()), history: rates.changes().slice(0, 40) }));

// ---- the AI workforce: the operating model, each agent's 360 view, its job rules and the jobs people assign it ----
app.get("/api/workforce", (_req, res) => res.json(workforceView()));
app.get("/api/agents/:agentKey/360", (req, res) => res.json(agent360(req.params.agentKey)));
// What the agent's next conversation with a guest (or a contact) would remember, without counting it as used.
app.get("/api/agents/:agentKey/memory/preview", (req, res) => {
  const guestId = /^[A-Z]\d{4,6}$/.test(String(req.query.guestId ?? "")) ? String(req.query.guestId) : null;
  const contact = /^[a-z][a-z0-9_]{1,39}$/.test(String(req.query.contact ?? "")) ? String(req.query.contact) : null;
  res.json(memoryPreview(req.params.agentKey, { guestId, contact }));
});
const startRoles = () => new Map(access.roles().map((r) => [r.id, { name: r.name, canStart: r.permissions.includes("*") || r.permissions.includes("missions.start") }]));
app.put(
  "/api/agents/:agentKey/jobs/rules",
  accessRoute(async (req, identity) => {
    const key = req.params.agentKey;
    const reason = reasonOf(req.body);
    const { rules, changes } = await agentJobs.setRules(key, req.body ?? {}, identity.name, { roles: startRoles() });
    for (const c of changes) access.audit(identity, { category: "agent", action: "Changed an agent's job rules", target: `${AGENTS[key].name} · ${c.what}`, detail: `${c.from} → ${c.to}${reason ? ` · “${reason}”` : ""}` });
    return rules;
  }),
);
app.post(
  "/api/agents/:agentKey/jobs/rules/reset",
  accessRoute(async (req, identity) => {
    const key = req.params.agentKey;
    const { rules, changed } = await agentJobs.reset(key);
    const reason = reasonOf(req.body);
    if (changed) access.audit(identity, { category: "agent", action: "Reset an agent's job rules to the defaults", target: AGENTS[key].name, detail: reason ? `“${reason}”` : "" });
    return rules;
  }),
);
// A person gives an agent a job: a built-in mission or a designed workflow, about a guest, a waitlist entry or an asset,
// with a priority and a due time. The engine starts it as a live mission once the agent's job rules allow it.
app.post(
  "/api/agents/:agentKey/jobs",
  accessRoute((req, identity) => assignJob(identity, req.params.agentKey, req.body ?? {}, { via: "app" })),
);

// ---- Microsoft Teams: the bot's connection, who has the app, its settings, the app package and a test message ----
app.get("/api/teams", (_req, res) => res.json(teams.view()));
app.get("/api/teams/app-package", (_req, res) => {
  const pkg = teams.appPackage();
  res.set({ "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="${pkg.fileName}"`, "Cache-Control": "no-store" }).send(pkg.zip);
});
// The agents' portraits on Teams cards (JPEG: Teams does not show WebP everywhere).
app.get("/api/teams/assets/agents/:file", (req, res) => {
  if (!/^[a-z][a-z0-9-]{1,15}\.jpg$/.test(req.params.file)) return res.status(404).end();
  res.sendFile(req.params.file, { root: path.join(TEAMS_ASSETS, "agents"), dotfiles: "deny", maxAge: "7d", headers: { "X-Content-Type-Options": "nosniff" } }, (error) => {
    if (error && !res.headersSent) res.status(404).end();
  });
});
// The app's icon on Teams cards and on the A2A agent card. Teams fetches card pictures without a sign-in, so they all
// live under /api/teams/assets, which Container Apps authentication leaves open (infra/modules/app-auth.bicep).
app.get("/api/teams/assets/app-icon.png", (_req, res) => {
  res.sendFile("app-icon-180.png", { root: path.join(import.meta.dirname, "..", "dist", "brand"), maxAge: "7d", headers: { "X-Content-Type-Options": "nosniff" } }, (error) => {
    if (error && !res.headersSent) res.status(404).end();
  });
});
// An Agent Studio agent's crest as a PNG, in the theme's colours (Teams cards need an image file).
app.get("/api/teams/assets/crests/:file", (req, res) => {
  const agent = AGENTS[/^([a-z0-9_]{1,32})\.png$/.exec(req.params.file)?.[1]];
  if (!agent?.custom) return res.status(404).end();
  const { accent, highlight } = branding.view().theme.colors;
  res.set({ "Cache-Control": "public, max-age=86400", "X-Content-Type-Options": "nosniff" }).type("png").send(crestPng(agent.name, { accent, gold: highlight }));
});
app.put(
  "/api/teams/settings",
  accessRoute(async (req, identity) => {
    const { settings, changes } = await teams.updateSettings(req.body ?? {});
    if (changes.length) access.audit(identity, { category: "integration", action: "Changed the Microsoft Teams settings", target: "Microsoft Teams", detail: changes.join(" · ") });
    return settings;
  }),
);
app.post("/api/teams/test", accessRoute((req, identity) => teams.sendTest({ by: identity.name })));
app.post("/api/teams/digest", accessRoute((req, identity) => teams.sendDigest({ by: identity.name })));
// The approval simulator: an AI agent asks for a decision, and the approver's Approve or Reject is pressed from the console.
app.get("/api/teams/simulator", (_req, res) => res.json(teams.simulatorView()));
app.post("/api/teams/simulator/rate-change", accessRoute((req, identity) => teams.simulateRateChange(identity, req.body ?? {})));
app.post(
  "/api/teams/simulator/decide",
  accessRoute((req, identity) => teams.simulateDecision(identity, String(req.body?.ref ?? ""), String(req.body?.verb ?? ""), req.body?.comment ?? "")),
);

// ---- Integration Hub › Copilot & MCP (Microsoft 365 Copilot, Agent 365 and other agents): the MCP server's tools, connector keys, the Copilot agent package, the test consoles ----
app.get("/api/copilot", (_req, res) => res.json(copilot.view()));
// Microsoft Agent 365 › Microsoft Entra Agent ID: whether the organisation's Entra still lets each registered agent act; check now.
app.get("/api/agent365/identities", (_req, res) => res.json(agentIdentity.view()));
app.post("/api/agent365/identities/check", errorRoute(() => agentIdentity.check()));
app.post("/api/copilot/keys", accessRoute((req, identity) => copilot.createKey(identity, req.body ?? {})));
app.delete(
  "/api/copilot/keys/:keyId",
  accessRoute((req, identity) => {
    if (!CONNECTOR_KEY_ID.test(req.params.keyId)) throw Object.assign(new Error("No such key"), { status: 404 });
    return copilot.revokeKey(identity, req.params.keyId);
  }),
);
app.post("/api/copilot/try", accessRoute((req, identity) => copilot.tryTool(identity, req.body ?? {})));
app.post("/api/copilot/try-a2a", accessRoute((req, identity) => copilot.tryA2a(identity, req.body ?? {})));
// ---- Integration Hub: the TM Forum Open APIs' traffic, listeners and deliveries, and a call tried from the console ----
app.get("/api/integrations", (_req, res) => res.json(integrationHub()));
app.get("/api/integrations/tmf", (_req, res) => res.json(tmf.view()));
app.post("/api/integrations/tmf/try", accessRoute((req, identity) => tmf.tryCall(identity, req.body ?? {})));
app.post(
  "/api/integrations/tmf/listeners/:listenerId/test",
  accessRoute((req, identity) => {
    if (!/^HUB-[0-9A-F]{6}$/.test(req.params.listenerId)) throw Object.assign(new Error("No such listener"), { status: 404 });
    return tmf.test(identity, req.params.listenerId);
  }),
);
app.get("/api/copilot/agent-package", (req, res) => {
  const pkg = copilot.agentPackage({ ref: typeof req.query.ref === "string" ? req.query.ref.trim() : null, auth: req.query.auth === "key" ? "key" : "entra" });
  res.set({ "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="${pkg.fileName}"`, "Cache-Control": "no-store" }).send(pkg.zip);
});
// ---- Integration Hub › Webhooks & signals: the connectors, the signals they sent and a test signal from the console ----
app.get("/api/signal-hub", (_req, res) => res.json(signalHub.view()));
app.post("/api/signal-hub/test/:connector", accessRoute((req, identity) => signalHub.test(identity, req.params.connector)));

// ---- autonomous operations: the plant's predictions, the agents' decisions by policy and the value they create ----
const DECISION_ID = /^AD-[0-9A-F]{6}$/;
const SIGNAL_ID = /^[a-z]{2,8}-[A-Za-z0-9-]{1,60}$/;
app.get("/api/fleet", (_req, res) => res.json({ ...fleet.view(), insights: fleet.insights() }));
app.get("/api/autonomy", (_req, res) => res.json(autonomy.view()));
app.post("/api/autonomy/policy", errorRoute((req) => autonomy.updatePolicy(req.body ?? {})));
app.post("/api/autonomy/decisions/:decisionId/:verdict", errorRoute(async (req) => {
  const { decisionId, verdict } = req.params;
  if (!DECISION_ID.test(decisionId) || !["approve", "decline"].includes(verdict)) throw Object.assign(new Error("Unknown decision"), { status: 404 });
  return decideAutonomy(req.identity, decisionId, verdict === "approve", { via: "app" });
}));
app.post("/api/autonomy/signals/:signalId/act", errorRoute((req) => {
  if (!SIGNAL_ID.test(req.params.signalId)) throw Object.assign(new Error("Unknown signal"), { status: 404 });
  // "Act now" is a person giving the agent the work: its job rules apply before the policy loop takes it on.
  const signal = autonomy.signals().find((s) => s.id === req.params.signalId);
  const by = operatorOf(req);
  const verdict = signal?.agent && !signal.mission ? agentJobs.check(signal.agent, { trigger: "operator", by }) : { ok: true };
  if (!verdict.ok) {
    agentJobs.log({ agent: signal.agent, trigger: "operator", outcome: "refused", what: signal.title, by: by.name, reason: verdict.reason });
    throw Object.assign(new Error(verdict.reason), { status: verdict.kind === "role" ? 403 : 409, denied: verdict.kind === "role", action: `Assign a job to ${AGENTS[signal.agent]?.name ?? signal.agent}` });
  }
  return asOperator(req, () => autonomy.actNow(req.params.signalId));
}));
app.get("/api/value", errorRoute(() => valueLedger.ledger()));
// ---- monitoring alarms: an edition's runbooks start on an NMS / fibre-monitoring alarm (SMS, WhatsApp, email or here) ----
app.get("/api/alarms", (_req, res) => res.json(networkAlarms.view()));
// The console stands in for the monitoring system: the alarm's text, or a runbook's sample alarm.
app.post("/api/alarms", errorRoute(async (req) => {
  const scenarioId = typeof req.body?.scenarioId === "string" && SCENARIO_PARAM.test(req.body.scenarioId) ? req.body.scenarioId : null;
  const text = String(req.body?.text ?? "").trim() || (scenarioId ? networkAlarms.sampleFor(designer.scenario(scenarioId)) : "");
  return networkAlarms.raise({ text, channel: "console", from: operatorOf(req).name ?? null, scenarioId });
}));

// ---- the network twin (Telecommunications edition): QNBN's fibre live on Azure Maps, faults simulated and analysed ----
const NETWORK_ID = /^(segment:|site:|circuit:|closure:|cell:)?[A-Z][A-Z0-9-]{1,24}$/;
const networkEnabled = () => industry.active().id === "telecom";
app.get("/api/network", (_req, res) => res.json({ enabled: networkEnabled(), edition: industry.active().id, maps: { clientId: config.maps.clientId || null, ready: Boolean(config.maps.clientId) }, ...networkTwin.view() }));
// The twin's headline figures alone (cables, sites, sensors, circuits down, 5G sites, homes): the home page's tiles.
app.get("/api/network/kpis", (_req, res) => res.json({ ...networkTwin.kpis(), maps: Boolean(config.maps.clientId) }));
// Qatar and the network under the AI Orchestrator's maps: coverage cells (the land), cables and places, compact.
app.get("/api/network/basemap", (_req, res) => res.set("Cache-Control", "private, max-age=300").json(basemap()));
app.get("/api/network/entities/:entityId", (req, res) => {
  const found = NETWORK_ID.test(req.params.entityId) ? networkTwin.entity(req.params.entityId) : null;
  return found ? res.json(found) : res.status(404).json({ error: "Not on the live network" });
});
app.post("/api/network/simulate", errorRoute(async (req) => {
  if (!networkEnabled()) throw Object.assign(new Error("Live Operations runs in the Telecommunications edition: switch to it first (Platform → Industry)"), { status: 409 });
  const target = String(req.body?.target ?? "");
  if (!NETWORK_ID.test(target)) throw Object.assign(new Error("Choose a cable, closure or central office on the map"), { status: 400 });
  return networkTwin.simulate({ kind: String(req.body?.kind ?? ""), target: target.replace(/^(segment|site|closure):/, ""), at: req.body?.at ?? null, by: operatorOf(req).name ?? null });
}));
app.post("/api/network/restore", errorRoute((req) => {
  const target = String(req.body?.target ?? "");
  if (!NETWORK_ID.test(target)) throw Object.assign(new Error("Choose what to restore"), { status: 400 });
  return networkTwin.restore(target.replace(/^(segment|site|closure):/, ""));
}));
app.post("/api/network/reset", errorRoute(async () => {
  await networkTwin.reset();
  return { ok: true };
}));
app.post("/api/network/analyze", errorRoute((req) => {
  const id = String(req.body?.id ?? "");
  if (!NETWORK_ID.test(id)) throw Object.assign(new Error("Choose something on the map"), { status: 400 });
  return networkTwin.analyze(id);
}));

// ---- the NOC features (server/noc): war room, OTDR, planning, the NOC wall, the CEO's and CTO's views ----
// Their routes are read at startup (server/noc/registry.js) into this router, which keeps their place before the
// console's own pages.
const nocRouter = createRouter();
app.use(nocRouter);

// ---- the 3D Digital Twin of the business (Telecommunications edition): West Bay core exchange and its district ----
const BTWIN_ID = /^[A-Za-z][\w-]{1,30}$/;
app.get("/api/btwin", (_req, res) => res.json(businessTwin.enabled ? businessTwin.view() : { enabled: false }));
app.get("/api/btwin/timeline", (_req, res) => res.json(businessTwin.enabled ? businessTwin.timeline() : { enabled: false }));
app.get("/api/btwin/scenarios", (_req, res) => res.json({ scenarios: businessTwin.scenarios() }));
app.get("/api/btwin/entities/:entityId", (req, res) => {
  const entity = BTWIN_ID.test(req.params.entityId) ? businessTwin.entity(req.params.entityId) : null;
  return entity ? res.json(entity) : res.status(404).json({ error: "That is not in the twin" });
});
app.post("/api/btwin/whatif", errorRoute((req) => businessTwin.whatIf({ scenario: String(req.body?.scenario ?? ""), target: req.body?.target ? String(req.body.target).slice(0, 40) : null })));
app.post("/api/btwin/whatif/:sessionId/run", errorRoute((req) => asOperator(req, () => businessTwin.runWhatIf(req.params.sessionId, req.body?.option ? String(req.body.option).slice(0, 40) : null, { by: operatorOf(req).name ?? null }))));
app.post("/api/btwin/restore", errorRoute((req) => businessTwin.restore({ by: operatorOf(req).name ?? null })));

// ---- Foresight: predictions with their drivers and next best actions, forecasts, anomalies, client health, scorecard ----
app.get("/api/foresight", errorRoute(() => foresight.view()));
app.get("/api/foresight/predictions", errorRoute(() => foresight.predictions()));
app.post("/api/foresight/predictions/:predictionId/act", errorRoute((req) => asOperator(req, () => foresight.act(req.params.predictionId, { by: operatorOf(req).name ?? null }))));
app.post("/api/foresight/autopilot", errorRoute((req) => foresight.setAutopilot({ enabled: req.body?.enabled, minProbability: req.body?.minProbability }, { by: operatorOf(req).name ?? null })));

// ---- QNBN's business records (Telecommunications edition): clients, fibre services, orders, tickets, incidents, SLA ----
const QNBN_ID = /^[A-Z][A-Z0-9-]{2,24}$/;
const qs = (value, max = 60) => (typeof value === "string" ? value.trim().slice(0, max) : "");
const found = (res, record, what) => (record ? res.json(record) : res.status(404).json({ error: `${what} not found` }));
app.get("/api/qnbn/overview", (_req, res) => res.json({ edition: industry.active().id, ...qnbn.overview() }));
app.get("/api/qnbn/clients", (req, res) => res.json(qnbn.clients({ q: qs(req.query.q), sector: qs(req.query.sector) })));
app.get("/api/qnbn/clients/:id", (req, res) => found(res, QNBN_ID.test(req.params.id) || /^c_[a-z0-9_]{2,40}$/.test(req.params.id) ? qnbn.client(req.params.id) : null, "Client"));
app.get("/api/qnbn/services", (req, res) => res.json(qnbn.services({ client: qs(req.query.client), product: qs(req.query.product), status: qs(req.query.status), segment: qs(req.query.segment), criticality: qs(req.query.criticality), q: qs(req.query.q), limit: Math.min(500, Number(req.query.limit) || 200) })));
app.get("/api/qnbn/services/:id", (req, res) => found(res, QNBN_ID.test(req.params.id) ? qnbn.service(req.params.id) : null, "Service"));
app.get("/api/qnbn/orders", (req, res) => res.json(qnbn.orders({ status: qs(req.query.status), stage: qs(req.query.stage), client: qs(req.query.client) })));
app.get("/api/qnbn/orders/:id", (req, res) => found(res, QNBN_ID.test(req.params.id) ? qnbn.order(req.params.id) : null, "Order"));
app.get("/api/qnbn/tickets", (req, res) => res.json(qnbn.tickets({ status: qs(req.query.status), priority: qs(req.query.priority), client: qs(req.query.client), incident: qs(req.query.incident), days: Math.min(120, Number(req.query.days) || 0) })));
app.get("/api/qnbn/tickets/:id", (req, res) => found(res, QNBN_ID.test(req.params.id) ? qnbn.ticket(req.params.id) : null, "Ticket"));
app.get("/api/qnbn/incidents", (_req, res) => res.json(qnbn.incidents()));
app.get("/api/qnbn/permits", (req, res) => res.json(qnbn.permits({ state: qs(req.query.state) })));
app.get("/api/qnbn/revenue", (req, res) => res.json(qnbn.revenue({ client: qs(req.query.client), months: Math.min(24, Number(req.query.months) || 12) })));
app.get("/api/qnbn/qos", (req, res) => res.json(qnbn.qos({ from: req.query.days ? Date.now() - Math.min(365, Number(req.query.days)) * 86_400_000 : null })));
app.get("/api/qnbn/impact", (req, res) => res.json(qnbn.impactOf(qs(req.query.segments, 400).split(",").filter((s) => QNBN_ID.test(s)))));
const flag = (v) => (v === "true" ? true : v === "false" ? false : null);
// Client service and commercial records (QNBN's B2B clients: complaints, billing, framework agreements, planned works, central office access, service reviews, damage claims).
app.get("/api/qnbn/complaints", (req, res) => res.json(qnbn.complaints({ status: qs(req.query.status), category: qs(req.query.category), client: qs(req.query.client, 80), severity: qs(req.query.severity), channel: qs(req.query.channel), open: flag(req.query.open), days: Math.min(365, Number(req.query.days) || 0), q: qs(req.query.q, 80), limit: Math.min(300, Number(req.query.limit) || 100) })));
app.get("/api/qnbn/complaints/stats", (req, res) => res.json(qnbn.complaintStats({ days: Math.min(365, Number(req.query.days) || 90) })));
app.get("/api/qnbn/complaints/:id", (req, res) => found(res, QNBN_ID.test(req.params.id) ? qnbn.complaint(req.params.id) : null, "Complaint"));
app.get("/api/qnbn/billing", (req, res) => res.json(qnbn.billing({ client: qs(req.query.client, 80) })));
app.get("/api/qnbn/invoices", (req, res) => res.json(qnbn.invoices({ client: qs(req.query.client, 80), status: qs(req.query.status), period: qs(req.query.period, 7), open: flag(req.query.open), limit: Math.min(300, Number(req.query.limit) || 60) })));
app.get("/api/qnbn/invoices/:id", (req, res) => found(res, QNBN_ID.test(req.params.id) ? qnbn.invoice(req.params.id) : null, "Invoice"));
app.get("/api/qnbn/disputes", (req, res) => res.json(qnbn.disputes({ client: qs(req.query.client, 80), status: qs(req.query.status), open: flag(req.query.open) })));
app.get("/api/qnbn/disputes/:id", (req, res) => found(res, QNBN_ID.test(req.params.id) ? qnbn.dispute(req.params.id) : null, "Billing dispute"));
app.get("/api/qnbn/agreements", (req, res) => res.json(qnbn.agreements({ client: qs(req.query.client, 80), type: qs(req.query.type), status: qs(req.query.status) })));
app.get("/api/qnbn/agreements/:id", (req, res) => found(res, QNBN_ID.test(req.params.id) ? qnbn.agreement(req.params.id) : null, "Agreement"));
app.get("/api/qnbn/works", (req, res) => res.json(qnbn.works({ status: qs(req.query.status), segment: qs(req.query.segment), client: qs(req.query.client, 80), upcoming: flag(req.query.upcoming), days: Math.min(120, Number(req.query.days) || 0), limit: Math.min(200, Number(req.query.limit) || 60) })));
app.get("/api/qnbn/works/:id", (req, res) => found(res, QNBN_ID.test(req.params.id) ? qnbn.work(req.params.id) : null, "Planned works"));
app.get("/api/qnbn/access", (req, res) => res.json(qnbn.accessRequests({ status: qs(req.query.status), client: qs(req.query.client, 80), site: qs(req.query.site), days: Math.min(120, Number(req.query.days) || 30), limit: Math.min(200, Number(req.query.limit) || 60) })));
app.get("/api/qnbn/access/:id", (req, res) => found(res, QNBN_ID.test(req.params.id) ? qnbn.accessRequest(req.params.id) : null, "Access request"));
app.get("/api/qnbn/reviews", (req, res) => res.json(qnbn.reviews({ client: qs(req.query.client, 80), period: qs(req.query.period, 10), status: qs(req.query.status) })));
app.get("/api/qnbn/reviews/:id", (req, res) => found(res, QNBN_ID.test(req.params.id) ? qnbn.review(req.params.id) : null, "Service review"));
app.get("/api/qnbn/claims", (req, res) => res.json(allClaims({ status: qs(req.query.status) })));
app.get("/api/qnbn/claims/:id", (req, res) => found(res, QNBN_ID.test(req.params.id) ? qnbn.claim(req.params.id) : null, "Damage claim"));
app.get("/api/qnbn/sync", (_req, res) => res.json({ dynamics: qnbnDynamics.view(), health: dynamicsHealth.view(), fabric: { database: fabric.enabled ? fabric.database : null, streaming: telecomStreaming() } }));

// ---- The agentic layer: guardrails, the Agent Mesh (A2A), the Decision Room, goals and learning ----
const opList = () => AGENT_OPERATIONS.map((o) => ({ key: o.key, label: o.label, group: o.group, limit: Boolean(o.limit), unit: o.unit ?? "QAR", canAsk: o.modes.includes("ask") }));
// ---- Human in the loop: what waits for a person, who is alerted on which channels and how it escalates ----
app.get("/api/human-loop", (_req, res) => res.json(humanLoop.view()));
app.put("/api/human-loop/settings", accessRoute((req, identity) => humanLoop.updateSettings(identity, req.body ?? {})));
app.put("/api/human-loop/rules/:kind", accessRoute((req, identity) => humanLoop.updateRule(identity, req.params.kind, req.body ?? {})));
app.delete("/api/human-loop/rules/:kind", accessRoute((req, identity) => humanLoop.resetRule(identity, req.params.kind)));
app.post("/api/human-loop/test", accessRoute((_req, identity) => humanLoop.test(identity)));
app.put("/api/human-loop/people/phone", accessRoute((req, identity) => humanLoop.setPhone(identity, req.body?.ref, req.body?.phone)));
for (const action of ["take", "done", "agents", "escalate"]) {
  app.post(`/api/human-loop/cases/:caseId/${action}`, accessRoute((req, identity) => humanLoop.act(req.params.caseId, action, identity, { via: "app", note: typeof req.body?.note === "string" ? req.body.note : "" })));
}
app.get("/api/guardrails", (_req, res) => res.json({ ...guardrails.view(), operations: opList(), agents: Object.values(AGENTS).map((a) => ({ key: a.key, name: a.name, title: a.title })) }));
app.post("/api/guardrails", errorRoute((req) => guardrails.add(req.body ?? {}, { by: whoIs(req).name, opKeys: AGENT_OPERATIONS.map((o) => o.key), source: req.body?.source === "ai" ? "ai" : "person" })));
app.post("/api/guardrails/draft", errorRoute((req) => guardrails.draft(req.body?.text, { operations: AGENT_OPERATIONS })));
app.post("/api/guardrails/test", errorRoute((req) => {
  const { agent, op } = req.body ?? {};
  if (!AGENTS[agent]) throw Object.assign(new Error("Choose an agent"), { status: 400 });
  const o = AGENT_OPERATIONS.find((x) => x.key === op);
  if (!o) throw Object.assign(new Error("Choose an operation"), { status: 400 });
  const amount = req.body?.amount === "" || req.body?.amount == null ? null : Number(req.body.amount);
  const own = agentAccess.profile(agent)?.ops[op];
  const base = !own ? { mode: "allow", reason: null } : own.mode === "deny" ? { mode: "deny", reason: "Denied in the agent's permissions" } : own.mode === "allow" && own.limit != null && amount != null && amount > own.limit ? { mode: o.modes.includes("ask") ? "ask" : "deny", reason: `Above the agent's own limit of ${limitText(op, own.limit)}` } : { mode: own.mode, reason: own.mode === "ask" ? "The agent's permissions ask a person" : null };
  return guardrails.test({ agent, op, amount, at: req.body?.at ?? null }, { ...base, canAsk: o.modes.includes("ask") });
}));
app.patch("/api/guardrails/:guardrailId", errorRoute((req) => guardrails.update(req.params.guardrailId, req.body ?? {}, { by: whoIs(req).name, opKeys: AGENT_OPERATIONS.map((o) => o.key) })));
app.delete("/api/guardrails/:guardrailId", errorRoute((req) => guardrails.remove(req.params.guardrailId, { by: whoIs(req).name })));
app.post("/api/guardrails/halt", errorRoute((req) => ({ halted: guardrails.halt({ by: whoIs(req).name, reason: req.body?.reason }) })));
app.post("/api/guardrails/resume", errorRoute((req) => ({ resumed: guardrails.resume({ by: whoIs(req).name }) })));

app.get("/api/mesh", (_req, res) => res.json(agentMesh.view()));
app.post("/api/mesh/send", errorRoute(async (req) => {
  const { partner, text, agent = null } = req.body ?? {};
  if (String(text ?? "").trim().length < 4) throw Object.assign(new Error("Write the request"), { status: 400 });
  const from = AGENTS[agent] ? agent : null;
  if (from) {
    const v = agentAccess.decide(from, "partner.request", { context: { what: `ask ${partner} (from the Agent Mesh page)`, by: whoIs(req).name } });
    if (v.mode === "deny") throw v.guardrail ? guardrailError(v) : Object.assign(new Error(`${AGENTS[from].name} may not work with partners' agents: ${v.reason}`), { status: 403 });
  }
  const answer = await agentMesh.send({ partner, text: String(text).slice(0, 2000), from, by: whoIs(req).name, purpose: "console" });
  return { reply: answer.reply, data: answer.data, state: answer.state, exchange: answer.exchange };
}));
app.post("/api/mesh/partners", errorRoute((req) => agentMesh.register({ url: req.body?.url, key: req.body?.key ?? null, by: whoIs(req).name })));
app.delete("/api/mesh/partners/:partnerId", errorRoute((req) => agentMesh.unregister(req.params.partnerId)));

app.get("/api/decisions", (_req, res) => res.json({ edition: industry.active().id, sessions: decisionRoom.list(), ready: Boolean(config.chat.endpoint && config.chat.deployment) }));
app.get("/api/decisions/:roomId", errorRoute((req) => decisionRoom.get(req.params.roomId)));
app.post("/api/decisions", errorRoute((req) => decisionRoom.convene({ topic: req.body?.topic, subject: req.body?.subject ?? null, by: whoIs(req) })));
app.post("/api/decisions/:roomId/whatif", errorRoute((req) => decisionRoom.whatIf(req.params.roomId, req.body ?? {})));
app.post("/api/decisions/:roomId/decide", errorRoute((req) => decisionRoom.decide(req.params.roomId, req.body ?? {}, whoIs(req))));

app.get("/api/goals", (_req, res) => res.json(goals.view()));
app.post("/api/goals", errorRoute((req) => goals.add(req.body ?? {}, whoIs(req))));
app.patch("/api/goals/:goalId", errorRoute((req) => goals.update(req.params.goalId, req.body ?? {}, whoIs(req))));
app.delete("/api/goals/:goalId", errorRoute((req) => goals.remove(req.params.goalId)));
app.post("/api/goals/interventions/:interventionId/launch", errorRoute(async (req) => ({ missionId: (await goals.launch(req.params.interventionId, whoIs(req))).id })));
app.post("/api/goals/interventions/:interventionId/plan", errorRoute((req) => goals.plan(req.params.interventionId, whoIs(req))));
app.post("/api/goals/interventions/:interventionId/dismiss", errorRoute((req) => goals.dismiss(req.params.interventionId, whoIs(req))));

// Knowledge sources: websites, documents and notes the agents learn from (Azure AI Search). Everyone sees them; people
// with "Knowledge sources" (Administer) add, change, refresh and remove them.
app.get(KNOWLEDGE, (req, res) => res.json(knowledgeSources.view(access.check(whoIs(req), "knowledge.manage").ok)));
app.get(`${KNOWLEDGE}/:sourceId`, errorRoute((req) => knowledgeSources.detail(req.params.sourceId)));
app.post(KNOWLEDGE, errorRoute((req) => knowledgeSources.add(req.body ?? {}, whoIs(req))));
app.patch(`${KNOWLEDGE}/:sourceId`, errorRoute((req) => knowledgeSources.update(req.params.sourceId, req.body ?? {}, whoIs(req))));
app.post(`${KNOWLEDGE}/:sourceId/refresh`, errorRoute((req) => knowledgeSources.refresh(req.params.sourceId, whoIs(req))));
app.delete(`${KNOWLEDGE}/:sourceId`, errorRoute((req) => knowledgeSources.remove(req.params.sourceId, whoIs(req))));
app.post("/api/knowledge/search", errorRoute((req) => knowledgeSources.trySearch(req.body?.query)));
// Organisations' logos: read from their official websites and kept with the app's data (Admin › Organisation logos).
app.get(BRANDS, (_req, res) => res.json(brands.view()));
app.get(`${BRANDS}/:brandId/logo`, async (req, res) => {
  const logo = brands.logoFile(req.params.brandId);
  if (!logo) return res.status(404).end();
  res.set({ "Content-Type": logo.contentType, "Cache-Control": "public, max-age=86400", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'" });
  res.sendFile(logo.file, (error) => error && !res.headersSent && res.status(404).end());
});
app.post(`${BRANDS}/refresh`, errorRoute(() => brands.refresh({ missingOnly: false })));
app.put(
  `${BRANDS}/:brandId`,
  adminRoute(async (req, identity) => {
    const changed = await brands.update(req.params.brandId, req.body ?? {});
    access.audit(identity, { category: "settings", action: "Changed an organisation's logo details", target: changed.name, detail: [req.body?.site != null ? `website ${changed.site ?? ""}` : null, Array.isArray(req.body?.aliases) ? `also known as ${changed.aliases.join(", ") || "no other name"}` : null].filter(Boolean).join(" · ") });
    return changed;
  }),
);
app.post(
  `${BRANDS}/:brandId/logo`,
  adminRoute(async (req, identity) => {
    const changed = await brands.upload(req.params.brandId, req.body ?? {});
    access.audit(identity, { category: "settings", action: "Uploaded an organisation's logo", target: changed.name });
    return changed;
  }),
);
app.get("/api/learning", (_req, res) => res.json(learning.view()));
app.post("/api/learning/lessons", errorRoute((req) => learning.teach(req.body ?? {}, whoIs(req))));
app.post("/api/learning/lessons/:lessonId/review", errorRoute((req) => learning.review(req.params.lessonId, req.body ?? {}, whoIs(req))));
app.post("/api/qnbn/quote", errorRoute((req) => qnbn.quote({ product: String(req.body?.product ?? "P2P-2"), distanceKm: Number(req.body?.distanceKm) || 0, connections: Number(req.body?.connections) || 1, addedLater: Boolean(req.body?.addedLater), education: Boolean(req.body?.education), homes: Number(req.body?.homes) || 0 })));
app.post("/api/qnbn/feasibility", errorRoute((req) => qnbn.feasibility({ from: qs(req.body?.from), to: qs(req.body?.to), product: qs(req.body?.product) || "P2P-2", connections: Math.min(48, Number(req.body?.connections) || 1), client: qs(req.body?.client) })));
app.post("/api/qnbn/orders", errorRoute((req) => qnbn.createOrder({ client: qs(req.body?.client), product: qs(req.body?.product) || "P2P-2", from: qs(req.body?.from), to: qs(req.body?.to), connections: Math.min(48, Number(req.body?.connections) || 1), title: qs(req.body?.title, 200), by: operatorOf(req).name ?? null, channel: "Console" })));
app.post("/api/qnbn/orders/:orderId/advance", errorRoute((req) => qnbn.advanceOrder(req.params.orderId, { stage: qs(req.body?.stage) || null, by: operatorOf(req).name ?? null })));
app.post("/api/qnbn/tickets", errorRoute((req) => qnbn.openTicket({ service: qs(req.body?.service), priority: qs(req.body?.priority) || "P3", title: qs(req.body?.title, 200), description: qs(req.body?.description, 800), cause: qs(req.body?.cause) || "splice", detectedBy: "Client (TT web portal)", by: operatorOf(req).name ?? null })));
app.post("/api/qnbn/complaints", errorRoute((req) => qnbn.openComplaint({ client: qs(req.body?.client, 80), contact: qs(req.body?.contact, 80) || null, channel: qs(req.body?.channel, 80) || undefined, category: qs(req.body?.category) || "account", severity: qs(req.body?.severity) || "Medium", subject: qs(req.body?.subject, 200), description: qs(req.body?.description, 1500), relatedType: qs(req.body?.relatedType) || null, related: QNBN_ID.test(qs(req.body?.related)) ? qs(req.body?.related) : null, service: QNBN_ID.test(qs(req.body?.service)) ? qs(req.body?.service) : null, by: operatorOf(req).name ?? null })));
app.post("/api/qnbn/complaints/:complaintId/:step", errorRoute((req) => qnbn.updateComplaint(req.params.complaintId, { action: req.params.step, note: qs(req.body?.note, 500) || null, rootCause: qs(req.body?.rootCause, 200) || null, resolution: qs(req.body?.resolution, 600) || null, compensation: qs(req.body?.compensation, 160) || null, compensationQar: Number(req.body?.compensationQar) || null, satisfaction: Number(req.body?.satisfaction) || null, by: operatorOf(req).name ?? null })));
app.post("/api/qnbn/invoices/:invoiceId/dispute", errorRoute((req) => qnbn.raiseDispute({ invoice: req.params.invoiceId, reason: qs(req.body?.reason, 120) || "rate", amount: Number(req.body?.amount), contact: qs(req.body?.contact, 80) || null, note: qs(req.body?.note, 600) || null, by: operatorOf(req).name ?? null })));
app.post("/api/qnbn/disputes/:disputeId/:step", errorRoute((req) => qnbn.updateDispute(req.params.disputeId, { action: req.params.step, outcome: qs(req.body?.outcome, 40) || "Credit note issued", creditAmount: req.body?.creditAmount ?? null, note: qs(req.body?.note, 600) || null, by: operatorOf(req).name ?? null, identity: req.identity ?? null })));
app.post("/api/qnbn/access", errorRoute((req) => qnbn.requestAccess({ client: qs(req.body?.client, 80), site: qs(req.body?.site, 40), purpose: qs(req.body?.purpose, 160) || undefined, visitors: Number(req.body?.visitors) || 1, start: qs(req.body?.start, 40) || null, hours: Number(req.body?.hours) || 3, emergency: req.body?.emergency === true, contact: qs(req.body?.contact, 80) || null, by: operatorOf(req).name ?? null, requester: req.identity ?? null })));
app.post("/api/qnbn/access/:accessId/decide", errorRoute((req) => qnbn.decideAccess(req.params.accessId, { decision: qs(req.body?.decision) === "Rejected" ? "Rejected" : "Approved", reason: qs(req.body?.reason, 200) || null, by: operatorOf(req).name ?? null, identity: req.identity ?? null })));
app.post("/api/qnbn/works/:workId/reschedule", errorRoute((req) => qnbn.rescheduleWork(req.params.workId, { days: Number(req.body?.days) || null, reason: qs(req.body?.reason, 300) || null, by: operatorOf(req).name ?? null })));
app.post("/api/qnbn/tickets/:ticketId/resolve", errorRoute((req) => qnbn.resolveTicket(req.params.ticketId, { resolution: qs(req.body?.resolution, 400) || null, by: operatorOf(req).name ?? null })));
// QNBN's spare parts (kept live in Dynamics 365 by server/qnbn-dynamics.js): the Inventory tab reads and acts as the agents do.
app.get("/api/qnbn/inventory", (req, res) => res.set("Cache-Control", "no-store").json(qnbnInventory.view({ q: qs(req.query.q, 60), warehouse: qs(req.query.warehouse, 10), status: qs(req.query.status, 10) })));
app.get("/api/qnbn/inventory/:sku", (req, res) => {
  const item = qnbnInventory.item(qs(req.params.sku, 40));
  return item ? res.set("Cache-Control", "no-store").json(item) : res.status(404).json({ error: "No such part" });
});
app.post("/api/qnbn/inventory/reserve", errorRoute((req) => qnbnInventory.reserve({ sku: qs(req.body?.sku, 40), qty: Number(req.body?.qty) || 1, warehouse: qs(req.body?.warehouse, 10) || null, near: qs(req.body?.near, 10) || null, for: qs(req.body?.for, 120) || null, by: operatorOf(req).name ?? null })));
app.post("/api/qnbn/inventory/issue", errorRoute((req) => qnbnInventory.issue({ id: qs(req.body?.id, 20) || null, sku: qs(req.body?.sku, 40) || null, warehouse: qs(req.body?.warehouse, 10) || null, qty: Number(req.body?.qty) || 1, engineer: qs(req.body?.engineer, 80) || null, by: operatorOf(req).name ?? null })));
app.post("/api/qnbn/inventory/transfer", errorRoute((req) => qnbnInventory.transfer({ sku: qs(req.body?.sku, 40), from: qs(req.body?.from, 10), to: qs(req.body?.to, 10), qty: Number(req.body?.qty) || 1, by: operatorOf(req).name ?? null })));
app.post("/api/qnbn/inventory/reorder", errorRoute((req) => qnbnInventory.reorder({ sku: qs(req.body?.sku, 40), qty: Number(req.body?.qty) || null, by: operatorOf(req).name ?? null })));

// Azure Maps without keys: the app's managed identity (Azure Maps Data Reader on the account) issues the browser a
// short-lived Microsoft Entra token for atlas.microsoft.com; the map sends it with the account's client ID.
let mapsToken = null;
app.get("/api/maps/token", async (_req, res) => {
  if (!config.maps.clientId) return res.status(503).json({ error: "Azure Maps is not configured (AZURE_MAPS_CLIENT_ID)" });
  try {
    if (!mapsToken || mapsToken.expiresOnTimestamp - Date.now() < 5 * 60_000) mapsToken = await credential.getToken("https://atlas.microsoft.com/.default");
    res.set("Cache-Control", "no-store").json({ token: mapsToken.token, expiresOn: new Date(mapsToken.expiresOnTimestamp).toISOString(), clientId: config.maps.clientId });
  } catch (error) {
    console.error("[maps] token:", error.message);
    res.status(signInExpired(error) ? 503 : 502).json({ error: "Could not get an Azure Maps token for the map" });
  }
});
// ---- autopilot: the day's hotel signals and the missions the agents start on them ----
app.get("/api/autopilot", (_req, res) => res.json(autopilot.view()));
// The plan a hotel date would get (read only): a showcase day checked ahead.
app.get("/api/autopilot/preview", (req, res) => {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date ?? "")) ? String(req.query.date) : hotelToday();
  res.json(autopilot.preview(date));
});
app.post("/api/autopilot/settings", errorRoute((req) => {
  // The autopilot's day of signals is simulated: a demo tool, so it stays off while they are (Admin › Platform).
  if (req.body?.enabled === true && !platformSettings.demoTools()) throw Object.assign(new Error("The autopilot's simulated signals are a demo tool, and the demo tools are off for this deployment (Admin › Platform)."), { status: 423 });
  return autopilot.updateSettings(req.body ?? {});
}));
// ---- agent operations: each agent's missions, calls, messages, decisions and value, filtered ----
const gzipAsync = promisify(gzip);
app.get("/api/agent-ops", async (req, res) => {
  let view;
  try {
    view = req.query.view === "summary" ? agentOps(req.query) : { ...agentOps(req.query), history: agentHistory.get() };
  } catch (error) {
    if (!error.status) throw error;
    return res.status(error.status).json({ error: error.message });
  }
  // Hundreds of missions with their timelines are mostly repeated keys: gzip makes them about seven times smaller.
  const body = JSON.stringify(view);
  if (body.length < 16_384 || !/\bgzip\b/.test(req.get("accept-encoding") ?? "")) return res.type("json").send(body);
  res.set({ "Content-Type": "application/json; charset=utf-8", "Content-Encoding": "gzip", Vary: "Accept-Encoding" });
  res.send(await gzipAsync(body));
});
// Hotel today's executive overview: 30 days of KPIs from Fabric (a fixed query, no request input), else the model.
app.get("/api/fabric/executive", errorRoute(() => executiveHistory.get()));
// The Telecommunications home page's Fabric charts: QNBN's last 30 days and 24 hours from NetworkOps.
app.get("/api/fabric/network", errorRoute(() => networkHistory.get()));
// QNBN in Dynamics 365, live: the counts and the records the app just wrote there.
app.get("/api/qnbn/crm-live", errorRoute(() => networkCrm()));
// A QNBN record by its QNBN ID, opened in the QNBN Network Operations app in Dynamics 365 (its list when the record is not there).
app.get("/api/qnbn/d365/open/:kind/:id", async (req, res) => {
  const { kind, id } = req.params;
  if (!D365_KINDS.includes(kind)) return res.status(404).type("text").send("Not a kind of QNBN record.");
  if (!qnbnDynamics.readable) return res.status(404).type("text").send("Dynamics 365 is not connected: a Global Administrator connects it in Admin › Integrations.");
  const reconnecting = () => res.status(503).type("text").send(`Dynamics 365 is reconnecting, so ${String(id).slice(0, 48)} does not open there just now. The console shows QNBN's own record meanwhile, and the changes made since then are written to Dynamics 365 as soon as it answers again.`);
  if (dynamicsHealth.view().state === "reconnecting") return reconnecting();
  try {
    const url = await qnbnDynamics.recordUrl(kind, id);
    const fallback = qnbnDynamics.links(await qnbnDynamics.app()).lists[qnbnDynamics.listOf(kind)];
    return res.redirect(302, url ?? fallback);
  } catch (error) {
    if (offline(error)) return reconnecting();
    console.warn("[qnbn-d365] open:", String(error.message).slice(0, 160));
    return res.status(502).type("text").send("Dynamics 365 could not be reached just now. Try again in a moment.");
  }
});
app.get("/api/fabric/kpis", fabricRoute(() => fabricInsights.kpis()));
app.get("/api/fabric/assets/:assetId", fabricRoute((req) => fabricInsights.asset(req.params.assetId)));

// ---- The Fabric tab: the workspace, the data explorer with a read-only KQL editor, the rows streaming in, and the
// report catalogue with AI on top (summaries grounded in the report's numbers, reports built from plain words). ----
const fabricTabRoute = (what) => async (handler, req, res) => {
  try {
    res.json(await handler(req));
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    console.error(`[fabric-tab] ${req.method} ${req.path}:`, error.message);
    res.status(signInExpired(error) ? 503 : 502).json({ error: startError(what, error) });
  }
};
const fabricData = (handler) => (req, res) => fabricTabRoute("Microsoft Fabric could not answer")(handler, req, res);
const fabricAi = (handler) => (req, res) => fabricTabRoute("The AI could not prepare it")(handler, req, res);
const REPORT_ID = /^[a-z0-9-]{2,40}$/;
const SAVED_ID = /^mine-[0-9a-f]{8}$/;
const TABLE_NAME = /^[A-Za-z][A-Za-z0-9]{1,40}$/;
const reportDays = (req) => Number(req.query.days ?? req.body?.days) || 30;
const reportId = (id) => {
  if (!REPORT_ID.test(id)) throw Object.assign(new Error("No such report"), { status: 404 });
  return id;
};
app.get("/api/fabric/workspace", fabricData(() => fabricWorkspace()));
app.get("/api/fabric/tables", fabricData(() => fabricTables()));
app.get("/api/fabric/tables/:name", fabricData((req) => {
  if (!TABLE_NAME.test(req.params.name)) throw Object.assign(new Error("No such table"), { status: 404 });
  return fabricTableDetail(req.params.name);
}));
app.get("/api/fabric/realtime", fabricData(() => fabricRealtime()));
app.post("/api/fabric/query", fabricData((req) => {
  const kql = typeof req.body?.kql === "string" ? req.body.kql : "";
  if (!kql.trim()) throw Object.assign(new Error("Write a KQL query first"), { status: 400 });
  return runFabricQuery(kql);
}));
app.get("/api/fabric/reports", fabricData(async () => ({ ...reportCatalogue(), mine: await listSavedReports() })));
app.post("/api/fabric/reports/ai", fabricAi((req) => buildFabricReport({ prompt: req.body?.prompt, days: req.body?.days, spec: req.body?.spec ?? null, history: req.body?.history ?? [] })));
app.get("/api/fabric/reports/saved", fabricData(() => listSavedReports()));
app.post("/api/fabric/reports/saved", fabricData((req) => saveFabricReport(req.body ?? {})));
app.put("/api/fabric/reports/saved/:id", fabricData((req) => {
  if (!SAVED_ID.test(req.params.id)) throw Object.assign(new Error("No such report in My reports"), { status: 404 });
  return updateSavedReport(req.params.id, req.body ?? {});
}));
app.delete("/api/fabric/reports/saved/:id", fabricData((req) => {
  if (!SAVED_ID.test(req.params.id)) throw Object.assign(new Error("No such report in My reports"), { status: 404 });
  return deleteSavedReport(req.params.id);
}));
app.get("/api/fabric/reports/:id", fabricData((req) => {
  const id = reportId(req.params.id);
  const fresh = req.query.fresh === "1";
  return SAVED_ID.test(id) ? runSavedReport(id, reportDays(req), { fresh }) : runReport(id, reportDays(req), { fresh });
}));
app.post("/api/fabric/reports/:id/summary", fabricAi((req) => {
  const id = reportId(req.params.id);
  const fresh = req.body?.fresh === true;
  return SAVED_ID.test(id) ? summarizeSavedReport(id, reportDays(req), { fresh }) : summarizeReport(id, reportDays(req), { fresh });
}));

// ---- passport self check-in at the lobby avatar (Azure AI Document Intelligence) ----
const kioskCalls = new Map();
const kioskCall = (callId) => (UUID.test(String(callId ?? "")) ? (kioskCalls.get(String(callId)) ?? null) : null);
/** The visitor is talking to the avatar: it learns who they are and welcomes them (or explains the referral). */
async function tellKiosk(call, result) {
  if (!call || call.finished) return;
  if (result.guest && (result.ok || result.outcome === "already_checked_in")) await call.identify(result.guest.id);
  call.note(checkins.note(result), { respond: true });
}
app.get("/api/checkin/arrivals", (_req, res) => res.json({ available: checkins.available && passportCheckIn(), arrivals: checkins.arrivals(), face: checkins.face() }));
// Self check-in is the hotel's (Admin › Live studio can switch it off): another edition's avatar has none.
const selfCheckIn = (handler) => (req, res, next) => (passportCheckIn() ? handler(req, res, next) : res.status(409).json({ error: "Self check-in is not offered here: it is the hotel's lobby avatar's (Admin › Live studio)" }));
app.post(CHECKIN_SCAN, selfCheckIn(async (req, res) => {
  const match = /^data:image\/(jpeg|png);base64,([A-Za-z0-9+/=]+)$/.exec(String(req.body?.image ?? ""));
  const image = match ? Buffer.from(match[2], "base64") : null;
  const magic = image && (match[1] === "jpeg" ? image[0] === 0xff && image[1] === 0xd8 : image.subarray(0, 4).toString("hex") === "89504e47");
  if (!image || !magic || image.length < 2_000 || image.length > MAX_IMAGE_BYTES) return res.status(400).json({ error: "Expected a JPEG or PNG photo of the passport's photo page (up to 4 MB)" });
  const call = kioskCall(req.body?.callId);
  try {
    const result = await checkins.scan(image, { flowSec: Number(req.body?.flowSec) });
    await tellKiosk(call, result);
    res.json(result);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    console.error("[checkin] scan failed:", error.message);
    if (call && !call.finished) call.note("SYSTEM: The passport reader is not responding right now. Apologise and send the visitor to the front desk a few steps away to check in.", { respond: true });
    res.status(502).json({ error: startError("The passport could not be read right now: please see the front desk", error) });
  }
}));
// Face check-in (the booking with a face on file): the kiosk compares the faces on the device and sends no image, only
// the distance it measured, its frames and its face engine; the server holds them to its own threshold.
app.post("/api/checkin/face", selfCheckIn(async (req, res) => {
  const call = kioskCall(req.body?.callId);
  try {
    const result = await checkins.faceCheckIn({ flowSec: Number(req.body?.flowSec), match: req.body?.match, guestId: typeof req.body?.guestId === "string" ? req.body.guestId : null });
    await tellKiosk(call, result);
    res.json(result);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    console.error("[checkin] face check-in failed:", error.message);
    if (call && !call.finished) call.note("SYSTEM: The self check-in could not complete right now. Apologise and send the visitor to the front desk a few steps away to check in.", { respond: true });
    res.status(500).json({ error: "The check-in could not be completed right now: please see the front desk" });
  }
}));
// Demo only: the presenter puts their own booking back to arriving today, to show the face check-in from the start.
app.post("/api/checkin/face/reset", async (_req, res) => {
  try {
    res.json({ face: await checkins.faceReset() });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    console.error("[checkin] face check-in reset failed:", error.message);
    res.status(500).json({ error: "The check-in could not be reset right now" });
  }
});

// The page itself carries the organisation's title, icon and splash screen, so a re-branded app never flashes the default
// brand; read again whenever a new UI build replaces it.
const INDEX_FILE = path.join(import.meta.dirname, "..", "dist", "index.html");
// The lobby kiosk uses this page's camera (self check-in), microphone (the avatar) and full screen; nothing embedded does.
const PAGE_POLICY = "camera=(self), microphone=(self), fullscreen=(self)";
let indexPage = { mtimeMs: 0, html: "" };
/** dist/index.html, read again whenever a new UI build replaces it. */
async function currentIndex() {
  const { mtimeMs } = await fs.stat(INDEX_FILE);
  if (mtimeMs !== indexPage.mtimeMs) indexPage = { mtimeMs, html: await fs.readFile(INDEX_FILE, "utf8") };
  return indexPage.html;
}
// The UI build being served (its entry script): a tab still running an older one loads it at its next page change.
app.get("/api/build", async (_req, res) => {
  const html = await currentIndex().catch(() => "");
  res.set("Cache-Control", "no-store").json({ build: html.match(/\/assets\/index-[\w-]+\.js/)?.[0] ?? null });
});
// The seven agents' built-in studio portraits (src/components/agentIdentity.js PORTRAITS): public/agents/<key>.webp.
const BUILT_IN_PORTRAITS = new Set(["concierge", "frontoffice", "transport", "operations", "finance", "hr", "it"]);
/**
 * The console's sign-in page (server/sign-in-page.js): what someone who is not signed in sees at the console's address
 * while sign-in is required, with a note after signing out (?signed-out=1) or when a session ended (?expired=1). Its
 * "Sign in with Microsoft" goes through Container Apps authentication and back to the page they asked for (?next=).
 */
function sendSignIn(req, res) {
  const nonce = randomBytes(16).toString("base64");
  const look = branding.view();
  const photoOf = (a) => look.agents?.[a.key]?.photo || (BUILT_IN_PORTRAITS.has(a.key) ? `/agents/${a.key}.webp` : a.portrait || null);
  const notice = req.query["signed-out"] !== undefined ? "signed-out" : req.query.expired !== undefined ? "expired" : null;
  res
    .set({ "Cache-Control": "no-store", "Content-Security-Policy": `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; img-src 'self' data:; font-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`, "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Permissions-Policy": "camera=(), microphone=(), geolocation=()" })
    .type("html")
    .send(
      signInPage({
        nonce,
        product: look.identity.productName,
        organisation: look.identity.organizationName,
        shortName: look.identity.shortName,
        tagline: look.identity.tagline,
        description: look.identity.description,
        logos: look.logos,
        colors: look.theme.colors,
        font: look.theme.font,
        edition: look.edition.id,
        agents: Object.values(AGENTS).map((a) => ({ name: a.name, title: a.title ?? "", portrait: photoOf(a) })),
        signInUrl: signInUrl(req.query.next),
        notice,
        tenantId: config.tenantId ?? null,
        year: new Date().getFullYear(),
      }),
    );
}
app.get(["/", "/index.html"], async (req, res, next) => {
  if (gateOn() && !signedIn(req)) return sendSignIn(req, res);
  try {
    const html = await currentIndex();
    res.set({ "Cache-Control": "no-cache", "Permissions-Policy": PAGE_POLICY }).type("html").send(branding.page(html));
  } catch {
    next();
  }
});
app.use(express.static(path.join(import.meta.dirname, "..", "dist"), { setHeaders: (res, file) => file.endsWith(".html") && res.set("Permissions-Policy", PAGE_POLICY) }));

// Never return stack traces to the browser (Express's default handler does outside production).
app.use((error, _req, res, _next) => {
  const status = error.status ?? error.statusCode ?? 500;
  if (status >= 500) console.error("Request failed:", error);
  res.status(status).json({ error: status >= 500 ? "Internal server error" : "Invalid request" });
});

const server = http.createServer(app);
const agentSockets = new WebSocketServer({ noServer: true });
const eventSockets = new WebSocketServer({ noServer: true });
const mediaSockets = new WebSocketServer({ noServer: true, perMessageDeflate: false });

// Cloud load balancers drop idle connections after about 4 minutes, and a browser that vanished never says goodbye.
const KEEPALIVE_MS = 30_000;
const lastPong = new WeakMap();
setInterval(() => {
  for (const ws of [...agentSockets.clients, ...eventSockets.clients]) {
    if (Date.now() - lastPong.get(ws) > 3 * KEEPALIVE_MS) ws.terminate();
    else ws.ping();
  }
}, KEEPALIVE_MS).unref();

// Browsers don't apply CORS to WebSockets, so also pin the Origin (cross-site WebSocket hijacking).
// A refused upgrade is a complete HTTP answer: the Container Apps ingress turns a bare status line into a 500.
const refuseUpgrade = (socket, status) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
server.on("upgrade", async (req, socket, head) => {
  const url = new URL(req.url, "http://localhost");
  const host = (req.headers.host ?? "").replace(/:\d+$/, "");
  // The audio of one of this app's calls, streamed by ACS: no browser Origin, so the token ACS signs it with is checked.
  if (url.pathname === "/ws/acs-media") {
    if (!config.hosted || !ALLOWED_HOSTS.has(host) || !(await verifyAcsToken(req.headers.authorization, config.acs.immutableId))) {
      refuseUpgrade(socket, "401 Unauthorized");
      return;
    }
    mediaSockets.handleUpgrade(req, socket, head, (ws) => connectLegMedia(ws, url));
    return;
  }
  const target = { "/ws/agent": agentSockets, "/ws/events": eventSockets }[url.pathname];
  if (!target || !ALLOWED_HOSTS.has(host) || !ALLOWED_ORIGINS.has(req.headers.origin)) {
    refuseUpgrade(socket, "403 Forbidden");
    return;
  }
  // The live updates carry the app's data and the agent socket its voice agents: with sign-in required, only people who
  // signed in, and with Access management enforced, only those who have a role here.
  const headers = { get: (name) => (name.toLowerCase() === "x-view-as" ? undefined : req.headers[name.toLowerCase()]) };
  if (gateOn() && !signedIn(headers)) {
    refuseUpgrade(socket, "401 Unauthorized");
    return;
  }
  if (config.access.requireSignIn) {
    const identity = access.identity(headers);
    await people.ensure(identity).catch(() => {});
    if (!checkRole(identity).ok) {
      refuseUpgrade(socket, "403 Forbidden");
      return;
    }
  }
  target.handleUpgrade(req, socket, head, (ws) => {
    lastPong.set(ws, Date.now());
    ws.on("pong", () => lastPong.set(ws, Date.now()));
    target.emit("connection", ws, url, req);
  });
});

const broadcast = (message) => {
  const data = JSON.stringify(message);
  for (const client of eventSockets.clients) if (client.readyState === WebSocket.OPEN) client.send(data);
};

const reindexTimers = new Map();
// A full rebuild indexes every guest: single-guest updates still waiting would only race it.
function cancelReindex() {
  for (const timer of reindexTimers.values()) clearTimeout(timer);
  reindexTimers.clear();
}
crm.on("guest", (guest) => {
  broadcast({ type: "guest.updated", guest });
  clearTimeout(reindexTimers.get(guest.id));
  reindexTimers.set(
    guest.id,
    setTimeout(() => {
      reindexTimers.delete(guest.id);
      const latest = crm.get(guest.id);
      if (latest) indexGuests([latest]).catch((error) => console.error(`Re-indexing ${guest.id} failed:`, error.message));
    }, 2000),
  );
});
crm.on("reset", () => broadcast({ type: "guests.reset" }));
// The autopilot's guests leave in batches: consoles reload once.
let removedTimer;
crm.on("removed", (guestId) => {
  clearTimeout(removedTimer);
  removedTimer = setTimeout(() => broadcast({ type: "guests.reset" }), 300);
  removeGuestDocuments(guestId).catch((error) => console.error(`Removing ${guestId} from the search index failed:`, error.message));
});
crm.on("conversation", (conversation) => broadcast({ type: "conversation.updated", conversation }));
workflows.on("workflow", (workflow) => broadcast({ type: "workflow.updated", workflow }));
workflows.on("reset", () => broadcast({ type: "guests.reset" }));
mailer.on("email", ({ html, text, ...email }) => broadcast({ type: "email.updated", email, quota: mailer.quota() }));
mailer.on("transport", (quota) => broadcast({ type: "email.transport", quota }));
inbox.on("message", (message) => broadcast({ type: "inbox.updated", message }));
inbox.on("status", (status) => broadcast({ type: "inbox.status", status }));
whatsapp.on("message", (message) => broadcast({ type: "whatsapp.updated", message }));
whatsapp.on("status", () => broadcast({ type: "whatsapp.status" }));
sms.on("message", (message) => broadcast({ type: "sms.updated", message }));
sms.on("status", () => broadcast({ type: "sms.status" }));
facility.on("tick", (snapshot) => eventSockets.clients.size && broadcast({ type: "facility.tick", facility: snapshot }));
// Calls in progress (they all run in this app) and the call settings: consoles follow them.
const pushCalls = () => broadcast({ type: "calls.updated", calls: { settings: callSettings.view(), live: liveCalls.list() } });
liveCalls.on("change", pushCalls);
callSettings.on("change", pushCalls);
// Consoles refetch the designer, the team and the app config (agent and partner names) after any designer change.
designer.on("change", () => broadcast({ type: "designer.updated" }));
designer.on("change", () => facility.useRegistry(designer.facilityRegistry()));
// Autonomous decisions and the value they create: consoles refetch (a burst of changes is one refetch).
let autonomyTimer;
const pushAutonomy = () => {
  clearTimeout(autonomyTimer);
  autonomyTimer = setTimeout(() => broadcast({ type: "autonomy.updated" }), 400);
};
autonomy.on("change", pushAutonomy);
valueLedger.on("change", pushAutonomy);
// A monitoring alarm started (or joined) a runbook: every console says so.
networkAlarms.on("alarm", (alarm) => broadcast({ type: "alarm.raised", alarm }));
// The Showcase's runs moved on: the booth's page refetches (a burst of changes is one refetch).
let boothTimer;
booth.on("change", () => {
  clearTimeout(boothTimer);
  boothTimer = setTimeout(() => broadcast({ type: "booth.updated" }), 400);
});
// The network twin (Telecommunications edition): state changes and its live sensors, to the consoles that follow it.
networkTwin.on("change", () => broadcast({ type: "network.updated" }));
networkTwin.on("tick", (live) => eventSockets.clients.size && industry.active().id === "telecom" && broadcast({ type: "network.tick", live }));
// The day's signals and what the agents did with them: consoles get the whole view.
autopilot.on("change", () => broadcast({ type: "autopilot.updated", autopilot: autopilot.view() }));
// A new look (Admin, or another industry edition): every console re-themes at once.
branding.on("change", () => broadcast({ type: "branding.updated", branding: branding.view() }));
// Roles, assignments, the directory or an agent's permissions changed: consoles reload who may do what.
let accessTimer;
const pushAccess = () => {
  clearTimeout(accessTimer);
  accessTimer = setTimeout(() => broadcast({ type: "access.updated" }), 300);
};
for (const source of [access, directory, agentAccess, agentJobs, approvers]) source.on("change", pushAccess);
// A dashboard renamed or restricted (Admin › Dashboards): its tab, its permission's name and its role's follow at once.
dashboards.on("change", () => {
  broadcast({ type: "dashboards.updated", dashboards: dashboards.view() });
  pushAccess();
});
// The platform's switches (Admin › Platform) and the industry lock: every console shows or hides what they govern.
platformSettings.on("change", () => broadcast({ type: "platform.updated", platform: platformView() }));
settings.on("change", ({ id }) => broadcast({ type: "settings.updated", id }));
industry.on("lock", () => {
  broadcast({ type: "industry.lock", change: industry.changeStatus() });
  broadcast({ type: "platform.updated", platform: platformView() });
});
// A new, renamed or deleted agent (Agent Studio, another industry edition) shows in AI agent access at once.
designer.on("change", pushAccess);
industry.on("change", pushAccess);
// Microsoft Teams: approvals sent and decided, alerts, chats and installs (consoles refetch the Teams page).
let teamsTimer;
teams.on("change", () => {
  clearTimeout(teamsTimer);
  teamsTimer = setTimeout(() => broadcast({ type: "teams.updated" }), 400);
});

// The dashboard is derived from guests, missions and the clock: push a fresh snapshot shortly after any change.
let hotelTimer;
const pushHotel = () => {
  clearTimeout(hotelTimer);
  hotelTimer = setTimeout(() => broadcast({ type: "hotel.updated", hotel: hotelSnapshot() }), 250);
};
for (const [emitter, events] of [
  [crm, ["guest", "reset"]],
  [workflows, ["workflow", "reset"]],
  [hotelClock, ["change"]],
  [designer, ["change"]],
  [reservations, ["change"]],
  [rates, ["change"]],
]) {
  for (const event of events) emitter.on(event, pushHotel);
}
setInterval(pushHotel, 20_000);

// Shared wiring between a browser socket and one AI voice session.
function attach(socket, call) {
  const sendJson = (message) => socket.readyState === WebSocket.OPEN && socket.send(JSON.stringify(message));
  const sendBinary = (buffer) => socket.readyState === WebSocket.OPEN && socket.send(buffer);
  call.on("ui", sendJson);
  let hungUp = false;
  const hangup = () => {
    if (hungUp) return;
    hungUp = true;
    sendJson({ type: "agent.hangup" });
  };
  return { sendJson, sendBinary, hangup };
}

function parseMessage(data) {
  try {
    const message = JSON.parse(data.toString());
    return { ...message, endReason: String(message.endReason ?? "").slice(0, 120) || null };
  } catch {
    return null;
  }
}

async function startSession(socket, call, sendJson, label, onStarted) {
  try {
    await call.open();
    if (socket.readyState !== WebSocket.OPEN) return call.abort();
    onStarted();
    console.log(`[${call.channel} ${call.id.slice(0, 8)}] AI session ready: ${label}`);
    sendJson({ type: "session.ready", callId: call.id, channel: call.channel });
  } catch (error) {
    console.error("Could not start the Voice Live session:", error.message);
    sendJson({ type: "error", message: startError("Could not start the AI voice session", error) });
    socket.close();
  }
}

agentSockets.on("connection", async (socket, url, req) => {
  // A console following one of this app's calls.
  if (url.searchParams.get("channel") === "watch") return liveCalls.watch(socket, url.searchParams.get("id") ?? "");
  // The walk-up avatar: the lobby screen's browser is the kiosk, so its camera, microphone and screen are part of the session.
  if (url.searchParams.get("channel") !== "concierge") return void socket.close(4400, "Unknown channel");
  // A browser cannot set headers on a WebSocket: the console's View as comes in the address.
  const identity = access.identity({ get: (name) => (name.toLowerCase() === "x-view-as" ? url.searchParams.get("as") : req.headers[name.toLowerCase()]) });
  const verdict = access.check(identity, "calls.place");
  if (!verdict.ok) return void socket.close(4403, "Not permitted: you need the Place and end calls permission");
  const channel = "concierge";
  // QNBN's avatar is its staff's assistant: it talks with whoever is signed in, never a visitor (server/live-studio.js).
  const staff = staffMode() ? identity : null;
  const guestId = staff ? null : url.searchParams.get("guestId") || null;
  const purpose = "concierge";
  if (guestId && !crm.get(guestId)) {
    socket.close(4400, "Unknown guest");
    return;
  }

  const call = new VoiceAgentCall({ guestId, purpose, channel, staff, greenScreen: url.searchParams.get("keyed") === "1", openingNote: staff ? null : openingNoteFor(url.searchParams.get("checkin"), guestId) });
  const { sendJson, sendBinary, hangup } = attach(socket, call);
  call.on("audio", sendBinary);
  call.on("video", sendBinary);
  call.on("clear-audio", () => sendJson({ type: "audio.clear" }));
  call.on("hangup", hangup);

  let started = false;
  socket.on("message", (data, isBinary) => {
    if (isBinary) return call.sendAudio(data);
    const message = parseMessage(data);
    if (message?.type === "conversation.start") call.begin();
    if (message?.type === "conversation.end") call.finish({ endReason: message.endReason ?? "ended at the kiosk" });
  });
  socket.on("close", () => {
    kioskCalls.delete(call.id);
    return started ? call.finish({ endReason: "kiosk closed" }) : call.abort();
  });
  await startSession(socket, call, sendJson, `${guestId ?? "walk-up visitor"} (${purpose})`, () => {
    started = true;
    kioskCalls.set(call.id, call);
  });
});

/** A visitor who checked in with their passport before talking to the avatar: it opens with their welcome. */
function openingNoteFor(checkinId, guestId) {
  const result = /^CI-[0-9a-f]{8}$/.test(checkinId ?? "") ? checkins.result(checkinId) : null;
  return result && result.guest?.id === guestId ? checkins.note(result) : null;
}

/** Rate changes go to the presenter (Revenue); the next Global Administrator stands in, for one the presenter asked for. */
function defaultRateApprovers() {
  const presenter = access.presenter();
  const admin = access.view().assignments.find((a) => a.roleId === "global-admin" && a.principalType === "user" && a.active && GUID.test(a.principalId ?? "") && a.principalId !== presenter.id);
  return [presenter.user && { id: presenter.id, note: "Revenue" }, admin && { id: admin.principalId, note: "Stands in" }].filter(Boolean);
}

const seeded = await crm.load();
// QNBN's client representatives ("rep:…") are the CRM's records too: every channel and process takes them like a guest.
crm.useVirtual(representative);
await telemetry.load();
// What every AI call used (Admin › AI control center): counted since the last start, and before.
await aiUsage.load().catch((error) => console.warn("[ai] the AI usage figures could not be read:", error.message));
// Who may do what: the directory (Microsoft Entra ID), roles and assignments, and the AI agents' permissions.
await directory.load();
await access.load();
// The home page's dashboards as Admin › Dashboards names and restricts them, and the platform's switches (demo tools).
await dashboards.load();
await platformSettings.load();
// What administrators customized in the app (Admin): read before the services that use it start.
await settings.load();
// The audit log: its store (Azure SQL, or its file), this instance's first entry, and every platform event from now on.
await auditLog.start();
auditPlatformEvents(platformEvents);
// The Dynamics 365 and Fabric connections saved in Admin › Integrations (config.js applied them at start).
await integrationSettings.load();
// Users and groups follow Microsoft Entra ID by themselves (hourly, while the app's identity may read the directory).
directory.startAutoSync();
await agentAccess.load();
// Who approves what the AI agents ask for: rate changes go to the presenter first, then another Global Administrator.
await approvers.load({ rates: defaultRateApprovers() });
await rates.load();
// Each agent's job rules: who may give it work, from which sources, at which hours.
await agentJobs.load();
agentJobs.useRoleNames((id) => access.role(id)?.name ?? id);
estate.start();
await hotelClock.load();
await mailer.load();
// Booth visitors' details (the QR code), loaded before the server takes requests (a form sent earlier would replace the
// file): the big screens count them live, never show who.
await leads.load();
leads.on("lead", (stats) => broadcast({ type: "leads.updated", stats }));
await inbox.load();
// The email desk: business email becomes the AI Orchestrator's plans, with a person in the loop where the rules want one.
inbox.useDesk(emailDesk);
emailDesk.start(inbox);
await whatsapp.load();
await sms.load();
// Who writes to the hotel: senders who proved who they are (booking reference and last name) are remembered for the stay.
await channelIdentity.load();
await callSettings.load();
// The active industry edition first: its own specialist agents are part of the team the designer puts in place.
await industry.load();
if (industry.startedAs()) access.audit({ kind: "system", name: "Deployment" }, { category: "industry", action: `Started as the ${industry.startedAs().name} edition`, target: industry.startedAs().name, detail: "A new deployment (INDUSTRY_EDITION); industry changes stay off" });
// Designer contacts and agents must be in place before missions resume: start from the local copy of the Azure SQL data.
await designer.loadCache();
// The active industry pack recasts the agents on top of what the designer saved, after every designer change; the
// organisation's own profiles of them (Admin › Agents) come last.
const layerAgents = () => {
  industry.overlayAgents();
  applyAgentProfiles(industry.active().id);
};
layerAgents();
// The organisation's branding (on top of the edition's defaults) names it in prompts, emails and documents.
await branding.load();
// Microsoft Agent 365 › Microsoft Entra Agent ID: the agents registered in the organisation's tenant act only while its
// Entra issues their agent identities a token (checked every minute). IT blocking or enabling one is audited and shown.
// Started once the agents and the product carry their edition's names: a registration is matched by its registry name.
agentIdentity.on("change", ({ name, agent, from, to, detail }) => {
  if (to === "blocked" || from === "blocked") {
    console.log(`[agent365] ${agent} (${name}): ${from ?? "starting"} → ${to}${detail ? `: ${detail}` : ""}`);
    access.audit({ kind: "system", name: "Microsoft Entra Agent ID" }, { category: "agent", action: to === "blocked" ? `IT blocked ${agent} in Microsoft Entra Agent ID: ${agent} stopped` : `IT enabled ${agent} again in Microsoft Entra Agent ID`, target: `${name} Identity`, detail: to === "blocked" ? detail ?? "" : "Microsoft Entra issues its token again" });
  } else if (to === "unknown" && detail) console.warn(`[agent365] ${agent} (${name}) not checked: ${detail}`);
  broadcast({ type: "agentic.updated", part: "agent365" });
});
industry.on("change", () => agentIdentity.check().catch(() => {}));
agentIdentity.start();
// The first check (the one start() began), summed up: after every restart the log says where each agent stands.
agentIdentity.check().then(
  (v) => v.enabled && console.log(v.applies ? `[agent365] Microsoft Entra Agent ID: ${v.counts.active} of ${v.counts.registered} agents active${v.counts.blocked ? `, ${v.counts.blocked} blocked by IT` : ""}${v.counts.unknown ? `, ${v.counts.unknown} not checked` : ""}` : `[agent365] Microsoft Entra Agent ID: ${v.registered} agents registered under other names (another edition runs): not checked`),
  () => {},
);
// Editions rename missions by their hotel names: a renamed playbook needs its new name in the vocabulary too.
for (const p of Object.values(PLAYBOOKS)) if (MISSION_LABELS[p.type] && MISSION_LABELS[p.type] !== p.label) console.warn(`[industry] mission ${p.type} is "${p.label}": update MISSION_LABELS in server/vocabulary.js`);
designer.on("change", layerAgents);
// Switching the industry recasts the agents once more at its end: the edition's profiles go back on top.
industry.on("applied", (pack) => applyAgentProfiles(pack.id));
// A Global Administrator changed an agent's profile: every screen, call and prompt uses it at once.
settings.on("change", ({ id }) => {
  if (id !== "agents.profiles") return;
  applyAgentProfiles(industry.active().id);
  broadcast({ type: "designer.updated" });
});
industry.on("change", () => broadcast({ type: "designer.updated" }));
await agentMemory.load();
crm.on("conversation", (c) => agentMemory.learnFromConversation(c));
workflows.on("workflow", (w) => agentMemory.learnFromMission(w));
agentMemory.on("change", () => broadcast({ type: "designer.updated" }));
facility.useRegistry(designer.facilityRegistry());
// A fresh booking system (first run) gets the saved customers and the saved edits of demo guests.
if (seeded) await designer.syncCustomers({ all: true }).catch((error) => console.error("[designer] customers could not be restored:", error.message));
await workflows.load();
// The hotel's reservation ledger (built the first time, then extended as the days go by) before the AI watch reads it.
await reservations.load();
// Data saved on an earlier day (or before the day was recorded) starts today's demo day; then check every minute.
const rolled = await newHotelDay({ reindex: false });
setInterval(() => newHotelDay().catch((error) => console.error("[day] could not start the new day:", error.message)), 60_000).unref();
mailer.start();
// Email: the inbox hands guests' emails to the AI concierge, which answers in each email's thread (ready before the first read).
await emailConcierge.start();
// Partners' AI agents over A2A (QNBN's service desk answers them): conversations a restart left open are closed.
await a2aDesk.start();
// The mailbox's inbox: the agents act on the emails that arrive (replies keep their mission's reference).
inbox.start();
hotelWatch.start();
await autonomy.load();
autonomy.start();
// The autopilot: the agents act on the day's signals (never while a presenter's voice call or the lobby avatar is live).
await autopilot.load();
// Its day of signals is simulated: with the demo tools off (a customer's deployment) it stays off.
const autopilotOff = () => (autopilot.enabled ? autopilot.updateSettings({ enabled: false }).then(() => console.log("[autopilot] off: the demo tools are off (Admin › Platform)")) : Promise.resolve());
if (!platformSettings.demoTools()) await autopilotOff().catch((error) => console.error("[autopilot] could not switch off:", error.message));
platformSettings.on("change", (view) => view.demoTools || autopilotOff().catch((error) => console.error("[autopilot] could not switch off:", error.message)));
autopilot.start({ busy: () => liveCalls.list().some((c) => c.transport !== "simulated") || kioskCalls.size > 0 });
// Microsoft Teams: approvals, alerts, the daily digest and chat with the AI workforce.
await teams.load();
teams.start();
// Integration Hub › Copilot & MCP: the connector keys and the calls Microsoft 365 Copilot, Agent 365 and other agents made.
await copilot.load();
// Integration Hub › Webhooks & signals: the signals business systems sent and what the agents did with them.
await signalHub.load();
// The AI Orchestrator: its conversations, and the plans still running (it follows their missions again).
await orchestrator.load();
orchestrator.on("thread", (thread) => broadcast({ type: "orchestrator.updated", thread }));
if (teams.enabled) console.log(`Microsoft Teams bot ${config.teams.botId}${config.teams.test ? " (TEST MODE: unsigned activities accepted, local Bot Connector)" : ""}`);
// Missions' calls are placed by this app (no console needs to be open).
startDialer();

// Azure work that failed at startup because the sign-in had expired runs again as soon as `az login` has been done.
function afterSignIn(task) {
  const timer = setInterval(async () => {
    try {
      await getToken();
    } catch {
      return;
    }
    clearInterval(timer);
    console.log("Azure sign-in is working again: resuming the setup that needed it.");
    task();
  }, 60_000);
}

/** After the search index was rebuilt: the edition's own documents, the records and the knowledge sources go back in. */
function afterIndexRebuild() {
  const pack = industry.active();
  if (pack.id !== "hospitality") industry.ensureIndexed(pack).catch((error) => console.warn(`[industry] ${pack.id} documents not indexed again: ${error.message}`));
  recordsIndex.refresh();
  knowledgeSources.reindexAll();
}

async function setUpSearchIndex() {
  // A different embeddings model (Admin › AI control center) makes the vectors incomparable: the index is built again too.
  if (seeded || rolled || (await documentCount()) === 0 || !(await embeddingsCurrent())) {
    cancelReindex();
    await rebuildIndex(crm.list());
    console.log("Search index built.");
    afterIndexRebuild();
  } else if (!(await hotelKnowledgeCurrent())) {
    // The hotel's documents changed in the code (a rebrand, new facilities); guest documents name its loyalty programme.
    await indexHotelKnowledge();
    await indexGuests(crm.list());
    console.log("Search index refreshed: the hotel's knowledge had changed.");
  }
}
const searchIndexSetup = () =>
  setUpSearchIndex().catch((error) => {
    console.error("Search index setup failed:", signInExpired(error) ? "the Azure sign-in has expired (run az login); it resumes by itself" : error.message);
    if (signInExpired(error)) afterSignIn(searchIndexSetup);
  });
searchIndexSetup();
getToken().catch((error) => console.error("Could not get an Azure token:", signInExpired(error) ? "the Azure sign-in has expired: run az login" : error.message));

server.on("error", (error) => {
  console.error(`Could not start the web server on port ${config.port}:`, error.message);
  process.exit(1);
});
// Every changing route the app registered, checked against Access management's permission table.
access.measure(app);
server.listen(config.port, config.listenHost, () => console.log(`AI Guest Concierge running at ${config.publicHost ? `https://${config.publicHost}` : `http://localhost:${config.port}`}`));
// The keys that verify ACS's call events and audio streams, before the first call (otherwise its first answer waits on them).
if (config.hosted)
  warmAcsKeys().then(
    (n) => console.log(`[acs] ${n} Call Automation signing keys ready: calls' events and audio streams are verified without waiting`),
    (error) => console.warn(`[acs] Call Automation signing keys not downloaded yet (${error.message}): the first call downloads them`),
  );
// Once running, one bad event must not end the demo (and every live call with it): log it and keep serving.
process.on("unhandledRejection", (reason) => {
  console.error("[process] unhandled rejection:", reason);
  auditLog.record({ category: "system", action: "Unhandled error", outcome: "failure", severity: "high", detail: String(reason?.message ?? reason).slice(0, 400), source: "process" });
});
process.on("uncaughtException", (error) => {
  console.error("[process] uncaught exception:", error);
  auditLog.record({ category: "system", action: "Uncaught exception", outcome: "failure", severity: "high", detail: String(error?.message ?? error).slice(0, 400), source: "process" });
});
// A new revision, a scale-in or a restart stops the container: the stop is logged and the audit log written first.
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.once(signal, () => {
    auditLog
      .stop(`Received ${signal} (a new revision, a restart or a scale-in)`)
      .catch(() => {})
      .finally(() => process.exit(0));
  });
}
// Azure SQL sign-in takes a few seconds (and a venue network may block it): connect once the app is up; screens update when it is ready.
const designerSetup = () =>
  designer
    .load()
    .then(async () => {
      if (/sign-in has expired/.test(designer.status.error ?? "")) return afterSignIn(designerSetup);
      // The active edition's pack may have grown since it was installed (new processes, specialist agents): add what this
      // copy of the app never installed, never what people deleted or renamed since.
      const active = industry.active().id;
      if (active === "hospitality" || designer.status.source !== "sql") return;
      const before = designer.editionScenarios().length;
      const record = await industry.install(active, designer, { onlyNew: true }).catch((error) => console.error(`[industry] ${active} pack not brought up to date:`, error.message));
      const added = designer.editionScenarios().length - before;
      if (record && added) console.log(`[industry] ${active}: ${added} new processes and ${Object.keys(record.agents ?? {}).length} specialist agents installed`);
    })
    .catch((error) => console.error("[designer] load failed:", error.message));
const designerReady = designerSetup();
// WhatsApp: read incoming messages and delivery receipts from the Event Grid queue; the AI concierge answers them.
await whatsappConcierge.start();
whatsapp.start();
// SMS: incoming texts and delivery reports through their own Event Grid queue; the same AI concierge answers them.
await smsConcierge.start();
sms.start();
facility.start();
// The network twin's faults raise the alarm the NMS would send: it starts the runbook made for that fault.
await networkTwin.load();
networkTwin.useAlarms(({ text, from, runbook }) => {
  const pack = industry.active().id;
  const scenario = designer.editionScenarios().find((s) => s.industry === pack && s.name === runbook && s.trigger?.type === "signal");
  return networkAlarms.raise({ text, channel: "twin", from, scenarioId: scenario?.id ?? null });
});
networkTwin.start();
// QNBN's business records follow the twin: a cut opens a major incident with one trouble ticket per client.
await qnbn.load();
qnbn.attachTwin(networkTwin);
qnbn.start();
// ... and Dynamics 365 Customer Service keeps them (cases with the SLA clock, orders, services) while the edition runs.
qnbnDynamics.start();
// The 3D Digital Twin of the business: West Bay core exchange and its district, live and 72 hours ahead.
await businessTwin.load();
businessTwin.useAutonomy(autonomy);
businessTwin.start();
businessTwin.on("event", (event) => broadcast({ type: "btwin.event", event }));
businessTwin.on("response", (response) => broadcast({ type: "btwin.response", response }));
// Foresight watches every source for what is likely next; with its autopilot on, the agents act on the likeliest risks.
await foresight.load();
foresight.start();
foresight.on("log", (entry) => broadcast({ type: "foresight.log", entry }));
// The TM Forum Open APIs publish ticket, order and alarm events to the listeners registered on their hubs.
await tmf.load();
tmf.start();
let qnbnTimer = null;
const qnbnUpdated = () => {
  clearTimeout(qnbnTimer);
  qnbnTimer = setTimeout(() => broadcast({ type: "qnbn.updated" }), 400);
};
qnbn.on("change", qnbnUpdated);
// Spare parts move with the work (a reservation, an issue to an engineer): the CRM's Inventory tab follows.
await qnbnInventory.load();
qnbnInventory.on("change", qnbnUpdated);
// The NOC features, on the twin and QNBN's records: their routes, state, schedules and live updates.
await mountNoc(nocRouter, { errorRoute, operatorOf, asOperator, broadcast: (message) => broadcast(message) });
// The agentic layer: guardrails first (every agent decision passes them), then the mesh, learning, the Decision Room and goals.
await guardrails.load();
await agentMesh.load();
await learning.load();
// Knowledge sources administrators added: their passages are found by every agent's knowledge search.
await knowledgeSources.load();
await brands.load();
brands.start();
knowledgeSources.useAudit((identity, entry) => access.audit(identity, entry));
// The records (clients, agreements, people, partner agents) in Azure AI Search, once the directory has loaded.
designerReady.finally(() => recordsIndex.start());
await decisionRoom.load();
await goals.load();
goals.start();
const agenticTimers = {};
const agentic = (part) => () => {
  clearTimeout(agenticTimers[part]);
  agenticTimers[part] = setTimeout(() => broadcast({ type: "agentic.updated", part }), 300);
};
guardrails.on("change", agentic("guardrails"));
agentMesh.on("exchange", agentic("mesh"));
decisionRoom.on("session", agentic("decisions"));
goals.on("change", agentic("goals"));
// Human in the loop: whatever waits for a person reaches a named person, and climbs its ladder until someone takes it.
await humanLoop.load();
humanLoop.start();
humanLoop.on("change", agentic("humanloop"));
learning.on("change", agentic("learning"));
knowledgeSources.on("change", agentic("knowledge"));
// Microsoft Fabric: stream the operational data to the active edition's KQL database (HotelOps, or QNBN's NetworkOps) and
// read its history back; switching the edition switches the database.
const fabricDatabaseFor = (edition) => config.fabric.databases[edition] || config.fabric.database;
await fabric.useDatabase(fabricDatabaseFor(industry.active().id));
industry.on("change", () => {
  const next = fabricDatabaseFor(industry.active().id);
  fabric.useDatabase(next).then((switched) => switched && console.log(`[fabric] now streaming to ${next} (the ${industry.active().name} edition)`)).catch((error) => console.error("[fabric] could not switch database:", error.message));
});
if (startFabricFeed()) {
  fabricInsights.start();
  startTelecomFeed();
  console.log(`Streaming to Microsoft Fabric: ${fabric.database} at ${fabric.queryUri}`);
}
// Microsoft Dynamics 365: guests, AI conversations, missions and hand-offs in Sales, Customer Service and Contact Center.
dynamics.on("updated", () => broadcast({ type: "dynamics.updated" }));
// A booking made or changed in Dynamics 365 starts the designed processes set to run "when a booking arrives from
// Dynamics 365", once per booking or change (server/designer-watch.js; the lead agent's job rules apply).
dynamics.on("booking", (event) => designerWatch.bookingArrived(event).catch((error) => console.error("[designer-watch] booking:", error.message)));
dynamics.start().catch((error) => console.error("[dynamics] could not start:", error.message));
// Record triggers: an armed process starts by itself for each new Dynamics 365 record that matches its conditions (the
// lead agent's job rules apply as for a booking from Dynamics 365).
designerWatch
  .start((scenario, record) => workflows.start("custom", { scenario, record, trigger: "record" }))
  .then(() => designerReady)
  .then(() => console.log(`[designer-watch] ${designerWatch.armed().length} armed record triggers`))
  .catch((error) => console.error("[designer-watch] could not start:", error.message));
// Schedules (at a time, or every so many minutes) and "When something happens" (a platform event): only the processes
// whose trigger someone switched on (server/designer-schedule.js, server/designer-events.js).
designerSchedule.start().catch((error) => console.error("[designer-schedule] could not start:", error.message));
designerEvents.start();
// A showcase day: just before its window, the bookings in Dynamics 365 are written with every guest checked in (the
// Fabric feed takes its own second snapshot then); later changes follow as the ledger changes.
let showcaseSynced = null;
let showcaseSyncing = false;
setInterval(async () => {
  const today = hotelToday();
  const show = showcaseOf(today);
  if (!show || showcaseSynced === today || showcaseSyncing || Math.min(realMinutes(), hotelClock.minutes()) < show.from - 20) return;
  showcaseSyncing = true;
  try {
    const run = await dynamics.syncReservations();
    // A run already going started before the window: try again in a minute.
    if (!run?.running) {
      showcaseSynced = today;
      console.log(`[showcase] ${today}: ${run?.written ?? 0} of ${run?.total ?? 0} bookings written to Dynamics 365 before the ${hhmm(show.from)} window`);
    }
  } catch (error) {
    console.error("[showcase] Dynamics 365 bookings:", error.message);
  } finally {
    showcaseSyncing = false;
  }
}, 60_000).unref();
inbound.start().catch((error) => console.error("[inbound] the incoming line could not start:", error.message));
// Platform events (server/platform-events-wiring.js): every module's moments as one stream, once every module has its
// state. Designed processes start on them and outbound webhooks send them (server/webhooks.js).
await wirePlatformEvents();
