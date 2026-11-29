import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { isDemoTenant } from "./demo-tenant.js";
import { savedValuesSync, settings } from "./settings.js";

const env = process.env;

// A required endpoint may also be one saved in Admin, so a customer corrects it in the app (Communications › Voice calls,
// AI control center): the deployment's, else the saved one, else the app cannot start.
const SAVED_ENDPOINTS = { VOICELIVE_ENDPOINT: ["comms.voice", "voiceLiveEndpoint"], EMBEDDING_ENDPOINT: ["platform.embeddings", "endpoint"], SEARCH_ENDPOINT: ["platform.search", "endpoint"] };

function required(name) {
  const [group, key] = SAVED_ENDPOINTS[name] ?? [];
  const saved = group ? savedValuesSync(group)[key] : undefined;
  const value = env[name]?.trim() || (typeof saved === "string" && /^https:\/\/[^\s/]+\/?$/i.test(saved.trim()) ? saved.trim() : "");
  if (!value) {
    console.error(`Missing required setting ${name} in the deployment (.env, see .env.example)${group ? ", and none saved in Admin" : ""}.`);
    process.exit(1);
  }
  return value;
}

const trimSlash = (url) => url.replace(/\/+$/, "");

// Microsoft Entra tenant IDs from a comma-separated setting (a token's tid is always one): anything else is reported.
function tenantList(name) {
  const list = String(env[name] ?? "").split(",").map((t) => t.trim().toLowerCase()).filter(Boolean);
  const ok = list.filter((t) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(t));
  if (ok.length < list.length) console.warn(`[config] ${name}: ignored ${list.length - ok.length} value(s) that are not tenant IDs (GUIDs)`);
  return [...new Set(ok)];
}

// A setting holding JSON, as text or as "base64:<the JSON in base64>" (no quotes to escape in a shell): null when it is
// empty or not JSON (reported by name only: it may hold secrets).
function jsonSetting(name) {
  let text = env[name]?.trim();
  if (!text) return null;
  try {
    if (text.startsWith("base64:")) text = Buffer.from(text.slice(7), "base64").toString("utf8");
    return JSON.parse(text);
  } catch {
    console.warn(`[config] ${name} is not valid JSON: ignored`);
    return null;
  }
}

// Only the hosted app does live work: it has the public HTTPS address ACS calls back on, and the ACS immutable ID that
// verifies ACS's tokens (the deployment's, or the one saved in Admin › Communications) or Azure Container Apps running
// it, so a deployment that connects Communication Services later is hosted from the start. A copy without them (a
// developer's laptop) never reads the live event queues or places calls.
const hosted = Boolean(env.PUBLIC_HOSTNAME?.trim() && (env.ACS_IMMUTABLE_ID?.trim() || env.CONTAINER_APP_NAME?.trim() || String(savedValuesSync("comms.acs").immutableId ?? "").trim()));
// The presenter's own booking: the only one with a face on file for the kiosk's face check-in.
const faceGuest = env.FACE_CHECKIN_GUEST?.trim() || "G2001";
// Where services and people outside the network reach the app when it isn't where the organisation's own people do:
// Azure Front Door's own address (<endpoint>-<hash>.<zone>.azurefd.net) while the console keeps its private Container
// Apps address. A bare host name; anything else is ignored with a warning, and the public host name is used.
const HOST_NAME = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/;
let callbackOverride = (() => {
  const value = env.CALLBACK_HOSTNAME?.trim().toLowerCase() ?? "";
  if (!value || HOST_NAME.test(value)) return value;
  console.warn(`[config] CALLBACK_HOSTNAME "${value.slice(0, 80)}" is not a host name (no https://, path or port): the app's public host name is used`);
  return "";
})();
// Where the source code, the infrastructure as code and the deployment guide live (the Deployment page links to it).
const repository = /^https:\/\/\S+$/.test(env.SOURCE_REPOSITORY_URL?.trim() ?? "") ? trimSlash(env.SOURCE_REPOSITORY_URL.trim()) : "https://github.com/zhshah/QNBN-AI-Workforce";

// Showcase days, for a live demonstration: the hotel is sold out (every room taken, every guest in before the window)
// and the autopilot's signals come in the window. SHOWCASE_DAYS="YYYY-MM-DD HH:MM-HH:MM", comma-separated; "off" for
// none. The default is the MEA Agentic Frontier Cup final.
function showcaseDays(value) {
  const days = [];
  for (const part of String(value).split(",")) {
    const m = part.trim().match(/^(\d{4}-\d{2}-\d{2})\s+(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/);
    if (!m) continue;
    const from = Number(m[2]) * 60 + Number(m[3]);
    const to = Number(m[4]) * 60 + Number(m[5]);
    if (from >= 2 * 60 && from < to && to <= 24 * 60) days.push({ date: m[1], from, to });
  }
  return days;
}

export const config = {
  port: Number(env.PORT ?? 3000),
  // This machine only, unless hosted: a container listens on 0.0.0.0 behind its HTTPS ingress.
  listenHost: env.LISTEN_HOST || "127.0.0.1",
  // The hosted app's own address (e.g. <app>.<environment>.swedencentral.azurecontainerapps.io), reached over HTTPS.
  publicHost: env.PUBLIC_HOSTNAME?.trim().toLowerCase() || "",
  // Where services and people outside the network call the app back (CALLBACK_HOSTNAME), else the public host name.
  get callbackHost() {
    return callbackOverride || this.publicHost;
  },
  set callbackHost(value) {
    callbackOverride = String(value ?? "").trim().toLowerCase();
  },
  hosted,
  repository,
  tenantId: env.AZURE_TENANT_ID || undefined,
  // Access management: ACCESS_REQUIRE_SIGN_IN=on enforces each Easy Auth principal's own roles (no presenter, no View
  // as; nothing changes without sign-in). Off (the demo): the presenter acts, or the identity the console views as.
  access: {
    requireSignIn: env.ACCESS_REQUIRE_SIGN_IN?.trim().toLowerCase() === "on",
    // Container Apps authentication (Easy Auth) in front of the console (infra/modules/app-auth.bicep): "required"
    // (everyone signs in), "open" (anyone with the link runs the whole demo without signing in; sign-in stays available)
    // or "" (none). Open: the booth leads need a signed-in account, and connector keys made without signing in end after
    // a week (server/copilot.js).
    signIn: ["required", "open"].find((mode) => mode === env.AUTH_SIGN_IN?.trim().toLowerCase()) ?? "",
    // A new deployment's first administrators (account names or object IDs, comma-separated): they act as Global
    // Administrators while nobody is assigned the role, so the organisation can set its own roles up.
    admins: (env.ACCESS_ADMINS ?? "")
      .split(",")
      .map((a) => a.trim().toLowerCase())
      .filter((a) => /^[^\s@"<>(),;:/\\]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$|^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(a)),
  },
  // Microsoft 365 Copilot (Entra SSO), Copilot Studio (OAuth 2.0) and other clients that sign people in call the MCP and
  // A2A endpoints with a person's Microsoft Entra ID token, and the agents act as that person. COPILOT_ENTRA_CLIENT_ID is
  // the Entra app that secures them; COPILOT_ENTRA_AUDIENCES adds audiences (the Application ID URI the Teams developer
  // portal's Entra SSO registration creates). Without either, only connector keys are accepted.
  // COPILOT_ENTRA_ALLOWED_TENANTS lists the organisations (tenant IDs) whose people may sign in, when Microsoft 365
  // Copilot is licensed in another tenant than the app's (default: the app's own only). People of another organisation
  // are not in the directory: Access management gives them roles by account name, else COPILOT_EXTERNAL_DEFAULT_ROLE (a
  // role ID or name; Global Administrator only for a demonstration). The app's own access to Azure and Microsoft 365 stays AZURE_TENANT_ID's.
  // Admin › Copilot & MCP sign-in replaces them while the app runs (server/platform-config.js).
  copilot: {
    entraClientId: env.COPILOT_ENTRA_CLIENT_ID?.trim().toLowerCase() || "",
    entraAudiences: (env.COPILOT_ENTRA_AUDIENCES ?? "").split(",").map((a) => a.trim()).filter(Boolean),
    entraTenantId: (env.COPILOT_ENTRA_TENANT_ID || env.AZURE_TENANT_ID || "").trim().toLowerCase(),
    // The organisation the directory and Access management's users belong to: everyone else is another organisation.
    homeTenantId: (env.AZURE_TENANT_ID || env.COPILOT_ENTRA_TENANT_ID || "").trim().toLowerCase(),
    entraAllowedTenants: tenantList("COPILOT_ENTRA_ALLOWED_TENANTS"),
    externalDefaultRole: env.COPILOT_EXTERNAL_DEFAULT_ROLE?.trim() || null,
    entraScope: env.COPILOT_ENTRA_SCOPE?.trim() || null,
    entraClients: (env.COPILOT_ENTRA_CLIENT_APPS ?? "").split(",").map((a) => a.trim()).filter(Boolean),
  },
  // Microsoft Agent 365: the agents registered in an organisation's tenant (scripts/agent365-register.ps1) act only while
  // its Microsoft Entra issues their agent identities a token (server/agent-identity.js). AGENT365_AGENTS:
  // {"edition":"telecom","agents":[{"key","name","blueprint","identity"}]}; AGENT365_SECRETS: {"<blueprint>":"<secret>"},
  // a container app secret (scripts/agent365-connect.ps1 writes both) or set in the app, kept in Key Vault (server/secrets.js
  // replaces `secrets` then).
  agent365: {
    tenantId: tenantList("AGENT365_TENANT_ID")[0] ?? "",
    agents: jsonSetting("AGENT365_AGENTS"),
    secrets: jsonSetting("AGENT365_SECRETS"),
  },
  // The organisation's identity. Admin → branding (server/branding.js) replaces name, brand, tagline, description,
  // product, terms and palette while the app runs, so read them when they are used, never at import time.
  hotel: {
    name: env.HOTEL_NAME || "Al Thuraya Grand Hotel & Resorts",
    brand: env.HOTEL_BRAND || "Al Thuraya",
    tagline: env.HOTEL_TAGLINE || "Qatari Hospitality, Reimagined.",
    description: "a five-star hotel in West Bay, Doha, Qatar, with 300 rooms",
    product: `${env.HOTEL_BRAND || "Al Thuraya"} AI Workforce`,
    terms: null,
    palette: { brand: "#0c192d", accent: "#23426b", highlight: "#a8864a" },
    emailLogo: undefined,
    agentName: env.AGENT_NAME || "Layla",
    // Admin › Organisation: a zone on UTC+3 all year (the days, schedules and Fabric reports are worked out on UTC+3).
    timeZone: "Asia/Qatar",
  },
  acs: {
    // Optional: a deployment may connect its Communication Services resource later, in Admin › Communications. Until
    // then calls, texts, ACS WhatsApp and ACS Email say so (ACS_SETUP below) and the rest of the app runs as usual.
    endpoint: trimSlash(env.ACS_ENDPOINT?.trim() || ""),
    // The resource's Azure Resource Manager ID: Admin › Communications reads its numbers, email domains and Event Grid
    // routes through it (empty: found by its endpoint among the resources the app's identity can read).
    resourceId: env.ACS_RESOURCE_ID?.trim() || "",
    // The hotel's phone number. A new deployment has none until one is bought for the Communication Services resource
    // (TECHNICAL-REFERENCE.md, "After deployment"): until then the app runs and calls and texts from it are off.
    callerId: env.ACS_CALLER_ID?.trim() || "",
    // The resource's immutable ID (a GUID): the audience of the tokens ACS signs its callbacks and media streams with.
    immutableId: env.ACS_IMMUTABLE_ID?.trim() || "",
  },
  voiceLive: {
    endpoint: trimSlash(required("VOICELIVE_ENDPOINT")),
    resourceId: env.VOICELIVE_RESOURCE_ID || "",
    model: env.VOICELIVE_MODEL || "gpt-realtime-1.5",
    apiVersion: env.VOICELIVE_API_VERSION || "2026-06-01-preview",
    // What the live transcripts are written with (the voice model itself hears the audio directly).
    transcribeModel: env.VOICELIVE_TRANSCRIBE_MODEL || "gpt-4o-transcribe",
    voiceEnglish: env.VOICE_ENGLISH || "en-US-Ava:DragonHDLatestNeural",
    voiceArabic: env.VOICE_ARABIC || "en-US-EmmaMultilingualNeural",
    avatarCharacter: env.AVATAR_CHARACTER || "celine",
    // Newer standard avatars (Celine, Nia, Rowan, Malik) have no styles: leave it empty for them.
    avatarStyle: env.AVATAR_STYLE ?? "",
    avatarBackground: env.AVATAR_BACKGROUND || "#0A1830FF",
  },
  // The AI services: Admin › AI control center replaces them (server/platform-config.js); the embeddings and the search index
  // when the app restarts, since it builds the index on them as it starts.
  chat: {
    endpoint: trimSlash(env.CHAT_ENDPOINT || required("VOICELIVE_ENDPOINT")),
    deployment: env.CHAT_DEPLOYMENT || "",
  },
  embeddings: {
    endpoint: trimSlash(required("EMBEDDING_ENDPOINT")),
    deployment: env.EMBEDDING_DEPLOYMENT || "text-embedding-3-small",
    dimensions: 1536,
  },
  search: {
    endpoint: trimSlash(required("SEARCH_ENDPOINT")),
    index: env.SEARCH_INDEX || "hotel-concierge",
  },
  // Azure Maps for the network twin: the account's client ID (keyless: the browser gets a Microsoft Entra token from this
  // app). Admin › Data & storage replaces it.
  maps: {
    clientId: env.AZURE_MAPS_CLIENT_ID?.trim() || "",
  },
  // Booth visitors who scan the QR code and leave their details (server/leads.js): each one is emailed to this address,
  // which the app never shows but to Global Administrators (Admin › Organisation). Empty = kept in the app only.
  leads: {
    notify: env.LEAD_NOTIFY_EMAIL?.trim() || "",
  },
  // The demonstration's own phone (the presenter's), for the people in the demo's starting records: only in the product's
  // own demo tenant. A customer's deployment ignores it, so none of its calls or texts ever reaches a test number.
  demoGuestPhone: (isDemoTenant() && env.DEMO_GUEST_PHONE?.trim()) || "",
  maxCallSeconds: Number(env.MAX_CALL_SECONDS ?? 600),
  transport: {
    vendorName: env.TRANSPORT_VENDOR_NAME || "Pearl Luxury Limousines",
    vendorPhone: env.TRANSPORT_VENDOR_PHONE || (isDemoTenant() && env.DEMO_GUEST_PHONE?.trim()) || "",
    // PO recipient. Empty = the PO email is rendered as a preview but not sent.
    vendorEmail: env.TRANSPORT_VENDOR_EMAIL || "",
    agentName: env.TRANSPORT_AGENT_NAME || "Karim",
    voice: env.VOICE_TRANSPORT || "en-US-Andrew:DragonHDLatestNeural",
    dispatcherName: env.DISPATCHER_NAME || "Rashid",
    dispatcherVoice: env.VOICE_DISPATCHER || "en-GB-RyanNeural",
  },
  // Admin › Organisation replaces the approval threshold.
  finance: {
    managerName: env.FINANCE_MANAGER_NAME || "Noura Al-Hajri",
    approvalThreshold: Number(env.PO_APPROVAL_THRESHOLD ?? 250),
  },
  email: {
    // Admin › Communications switches each channel off and on (applyCommunications below).
    enabled: true,
    sender: env.EMAIL_SENDER || "",
    replyTo: env.EMAIL_REPLY_TO || "",
    // Microsoft 365 mailbox the agents send from (Exchange Online through Microsoft Graph, with the app's identity). Set,
    // it is the only sender: emails wait while Exchange doesn't allow the app (never ACS Email). Empty = ACS Email only.
    mailbox: env.M365_MAILBOX || "",
    // Every agent email is delivered here (the email shows who it was meant for). Empty = previews only.
    demoInbox: env.DEMO_INBOX || "",
    // The line at the foot of every agent email ({{agent}}, {{title}}, {{department}}, {{organisation}}) and the one added
    // when it carries its mission's reference ({{reference}}): Admin › Communications › Email words them.
    footer: "Sent by {{agent}} ({{title}}, {{department}}), an AI agent of {{organisation}}, West Bay, Doha, Qatar. Decisions with financial impact are approved by a person.",
    footerReference: "Reference {{reference}}: please keep it in the subject when you reply.",
    // ACS Email sending limits of the sender's domain (an Azure-managed domain 5 and 10, a custom domain 30 and 100 by default).
    limitPerMinute: Number(env.EMAIL_LIMIT_PER_MINUTE ?? 5),
    limitPerHour: Number(env.EMAIL_LIMIT_PER_HOUR ?? 10),
    // Exchange Online allows 30 messages a minute per mailbox (and 10,000 recipients a day).
    exchangeLimitPerMinute: Number(env.EXCHANGE_LIMIT_PER_MINUTE ?? 30),
    exchangeLimitPerHour: Number(env.EXCHANGE_LIMIT_PER_HOUR ?? 300),
    // ACS Email's delivery reports (delivered, bounced, suppressed…): Event Grid puts them on this queue; empty = the
    // emails show what ACS Email accepted only.
    eventsQueue: (hosted && env.EMAIL_EVENTS_QUEUE?.trim()) || "",
    // Incoming email: the agents read the mailbox's inbox and act on replies (on by default only when hosted;
    // INBOX_READ=on|off wins). Test emails (POST /api/inbox/test) only on a copy that is not hosted, or with INBOX_TEST=on.
    inbox: {
      read: { on: true, off: false }[env.INBOX_READ?.trim().toLowerCase()] ?? hosted,
      test: !hosted || env.INBOX_TEST?.trim().toLowerCase() === "on",
    },
  },
  // WhatsApp through ACS Advanced Messaging or Infobip. WHATSAPP_PROVIDER=infobip|acs picks the line the hotel answers
  // on; unset: Infobip when configured, else ACS. The ACS channel ID is learned from the first incoming message when not set.
  whatsapp: {
    enabled: true,
    provider: ["infobip", "acs"].includes(env.WHATSAPP_PROVIDER?.trim().toLowerCase()) ? env.WHATSAPP_PROVIDER.trim().toLowerCase() : "",
    channelId: env.WHATSAPP_CHANNEL_ID || "",
    number: env.WHATSAPP_NUMBER || env.ACS_CALLER_ID || "",
    eventsQueue: (hosted && env.WHATSAPP_EVENTS_QUEUE) || "",
    // Who the AI concierge answers: "known" (guests and contacts in the app, and senders who verified their booking),
    // "all" (anyone; unknown senders verify before it acts on a booking) or "off".
    aiReplies: ["known", "all", "off"].includes(env.WHATSAPP_AI_REPLIES) ? env.WHATSAPP_AI_REPLIES : "known",
    // Approved template (name:language) for updates outside WhatsApp's 24-hour window; its body takes the update as {{1}}.
    template: env.WHATSAPP_TEMPLATE || "",
  },
  // WhatsApp through Infobip: the hotel's dedicated sender; incoming messages and delivery reports arrive on
  // /api/whatsapp/infobip with the webhook token. The hosted app points the sender's inbound configuration (WhatsApp and
  // SMS) at its webhooks at startup unless INFOBIP_FORWARDING=off.
  infobip: {
    baseUrl: trimSlash((env.INFOBIP_BASE_URL || "").trim().replace(/^(?!https?:\/\/)(?=.)/, "https://")),
    apiKey: env.INFOBIP_API_KEY || "",
    whatsappSender: (env.INFOBIP_WHATSAPP_SENDER || "").replace(/\D/g, ""),
    // Preferred approved template (name:language) for messages outside the 24-hour window; else the best one that fits.
    whatsappTemplate: env.INFOBIP_WHATSAPP_TEMPLATE || "",
    webhookToken: env.INFOBIP_WEBHOOK_TOKEN || "",
    forwarding: env.INFOBIP_FORWARDING?.trim().toLowerCase() !== "off",
    // The hotel's two-way Infobip number for texts to countries the ACS number cannot reach (Qatar included); delivery
    // reports and incoming texts arrive on /api/sms/infobip with the webhook token.
    smsSender: (env.INFOBIP_SMS_SENDER || "").replace(/\D/g, ""),
  },
  // SMS through ACS SMS, from the hotel's SMS-enabled number; incoming texts and delivery reports arrive through Event Grid.
  sms: {
    enabled: true,
    // The lines texts go out on: "auto" (the ACS number in its own country, Infobip everywhere else), "acs" or "infobip".
    provider: "auto",
    from: env.SMS_FROM || env.ACS_CALLER_ID || "",
    eventsQueue: (hosted && env.SMS_EVENTS_QUEUE) || "",
    // Who the AI concierge answers by text: "known" (guests, contacts and verified senders), "all" or "off".
    aiReplies: ["known", "all", "off"].includes(env.SMS_AI_REPLIES) ? env.SMS_AI_REPLIES : "known",
    // Country codes the sender can text: an ACS sender works only in its own country (toll-free and 10DLC numbers: +1).
    countries: (env.SMS_COUNTRIES ?? ((env.SMS_FROM || env.ACS_CALLER_ID || "").startsWith("+1") ? "+1" : ""))
      .split(",")
      .map((code) => code.trim())
      .filter((code) => /^\+\d{1,4}$/.test(code)),
    // ACS Messaging Connect (preview): a partner number in the ACS resource texts the other countries (190+), still
    // through the ACS SMS API and Event Grid; the partner's API key routes each request.
    messagingConnect: {
      from: env.SMS_MC_FROM || "",
      apiKey: env.SMS_MC_API_KEY || "",
      partner: env.SMS_MC_PARTNER || "infobip",
    },
  },
  // Incoming phone calls: Event Grid puts IncomingCall events for the resource's numbers on this queue; the hosted app
  // answers every call itself (ACS media streaming). Empty = no inbound line.
  inbound: {
    eventsQueue: (hosted && env.INCOMING_CALLS_QUEUE) || "",
  },
  // Scenario designer settings (contacts, agents, designed scenarios) live in Azure SQL; Entra ID sign-in, no password.
  // Admin › Data & storage replaces them when the app restarts (it connects as it starts).
  designer: {
    sqlServer: env.SQL_SERVER || "",
    sqlDatabase: env.SQL_DATABASE || "",
  },
  // Microsoft Fabric Real-Time Intelligence: the Eventhouse the app streams its operational data to (empty = off).
  fabric: {
    queryUri: trimSlash(env.FABRIC_QUERY_URI?.trim() || ""),
    database: env.FABRIC_DATABASE?.trim() || "",
    // An industry edition's own KQL database in the same Eventhouse (the Telecommunications edition's NetworkOps).
    databases: { telecom: env.FABRIC_DATABASE_TELECOM?.trim() || "" },
    databaseIds: { telecom: env.FABRIC_DATABASE_ID_TELECOM?.trim() || "" },
    workspaceId: env.FABRIC_WORKSPACE_ID?.trim() || "",
    workspaceName: env.FABRIC_WORKSPACE_NAME?.trim() || "",
    eventhouseId: env.FABRIC_EVENTHOUSE_ID?.trim() || "",
    databaseId: env.FABRIC_DATABASE_ID?.trim() || "",
    dashboardId: env.FABRIC_DASHBOARD_ID?.trim() || "",
    querysetId: env.FABRIC_QUERYSET_ID?.trim() || "",
  },
  // Microsoft Teams through Azure Bot Service. The bot's app ID is the managed identity it runs as (UserAssignedMSI), so
  // the hosted app's AZURE_CLIENT_ID is the default. These are the deployment's: Admin › Microsoft Teams sets the bot in
  // the app (server/teams-settings.js, applied at the end of this file, with `auth` and `resourceId`). TEAMS_TEST=on (a
  // copy that is not hosted only) accepts unsigned activities and talks to a local Bot Connector stand-in with a fake token.
  teams: {
    botId: (env.TEAMS_BOT_ID || env.AZURE_CLIENT_ID || "").trim().toLowerCase(),
    tenantId: (env.TEAMS_TENANT_ID || env.AZURE_TENANT_ID || "").trim().toLowerCase(),
    botName: env.TEAMS_BOT_NAME?.trim() || "bot-althuraya-workforce",
    test: env.TEAMS_TEST?.trim().toLowerCase() === "on" && !hosted,
  },
  // Passport self check-in at the lobby avatar: Azure AI Document Intelligence (prebuilt ID document model), keyless.
  // Admin › AI control center replaces it.
  docIntel: {
    endpoint: trimSlash(env.DOCINTEL_ENDPOINT?.trim() || env.VOICELIVE_ENDPOINT?.trim() || ""),
    apiVersion: env.DOCINTEL_API_VERSION || "2024-11-30",
  },
  faceCheckIn: { guestId: faceGuest },
  // Autopilot: the agents act on the hotel's signals all day (on by default only when hosted; AUTOPILOT=on|off wins).
  // AUTOPILOT_TEST_SPEED and AUTOPILOT_TEST_START (HH:MM) run its day faster from a given time: test copies only.
  autopilot: {
    enabled: { on: true, off: false }[env.AUTOPILOT?.trim().toLowerCase()] ?? null,
    testSpeed: Math.min(600, Math.max(1, Number(env.AUTOPILOT_TEST_SPEED) || 1)),
    testStart: /^\d{2}:\d{2}$/.test(env.AUTOPILOT_TEST_START?.trim() ?? "") ? env.AUTOPILOT_TEST_START.trim() : null,
  },
  showcase: showcaseDays(env.SHOWCASE_DAYS ?? "2026-10-21 13:00-17:00"),
  // Microsoft Dynamics 365 environments the app keeps in sync with its application user (empty = that part is off):
  // Sales (guests, AI conversations, upsells), Customer Service (missions as cases, guest bookings, AI conversations)
  // and Contact Center (hand-offs to people, unless D365_HANDOFFS=service sends them to Customer Service). Admin ›
  // Integrations replaces them (Connect) or switches one off (Modules) from the next start; the read-only modules (Field
  // Service, Customer Insights, Project Operations, the finance and operations apps, Business Central) are kept there.
  dynamics: {
    sales: trimSlash(env.D365_SALES_URL?.trim() || ""),
    service: trimSlash(env.D365_SERVICE_URL?.trim() || ""),
    contactCenter: trimSlash(env.D365_CONTACT_CENTER_URL?.trim() || ""),
    handoffs: ["service", "contactCenter"].includes(env.D365_HANDOFFS?.trim()) ? env.D365_HANDOFFS.trim() : null,
    // Guests never mirrored to Dynamics 365 (comma-separated IDs); the presenter's own booking never is.
    skipGuests: new Set([faceGuest, ...(env.D365_SKIP_GUESTS || "").split(",").map((id) => id.trim()).filter(Boolean)]),
    // Test copies only: mirror just these guests (and no mission without a guest), and tag their cases and tasks.
    onlyGuests: new Set((env.D365_ONLY_GUESTS || "").split(",").map((id) => id.trim()).filter(Boolean)),
    testTag: env.D365_TEST_TAG?.trim().slice(0, 12) || "",
  },
};

// The identity the deployment starts with (environment settings), before any Admin re-branding.
export const HOTEL_DEFAULTS = Object.freeze({ name: config.hotel.name, brand: config.hotel.brand, tagline: config.hotel.tagline, description: config.hotel.description });

// ---- connections an administrator set up in the app (Admin › Integrations, server/integration-settings.js) ----
// Saved there, they replace the deployment's settings for that system from the next start (the app restarts to apply
// them), so connecting the customer's own Dynamics 365 or Microsoft Fabric needs no code change and no redeployment.
// INTEGRATIONS_FILE: another file (the tests use a temporary one).
export const INTEGRATIONS_FILE = env.INTEGRATIONS_FILE || path.join(import.meta.dirname, "..", "data", "integrations.json");
/** Each connection's fields and where they live in `config`. */
export const INTEGRATION_PATHS = {
  dynamics: { sales: ["dynamics", "sales"], service: ["dynamics", "service"], contactCenter: ["dynamics", "contactCenter"], handoffs: ["dynamics", "handoffs"] },
  fabric: {
    queryUri: ["fabric", "queryUri"],
    database: ["fabric", "database"],
    databaseTelecom: ["fabric", "databases", "telecom"],
    workspaceId: ["fabric", "workspaceId"],
    workspaceName: ["fabric", "workspaceName"],
    eventhouseId: ["fabric", "eventhouseId"],
    databaseId: ["fabric", "databaseId"],
    databaseIdTelecom: ["fabric", "databaseIds", "telecom"],
    dashboardId: ["fabric", "dashboardId"],
    querysetId: ["fabric", "querysetId"],
  },
};
const URL_FIELDS = new Set(["sales", "service", "contactCenter", "queryUri"]);

/** A connection's values as `config` holds them ("" for none). */
export function integrationValues(kind, from = config) {
  return Object.fromEntries(Object.entries(INTEGRATION_PATHS[kind]).map(([key, keys]) => [key, String(keys.reduce((o, k) => o?.[k], from) ?? "")]));
}

/** Puts a connection's values into `config` (the shapes config uses: no trailing slash, null for no hand-offs). */
export function applyIntegration(kind, values, to = config) {
  for (const [key, keys] of Object.entries(INTEGRATION_PATHS[kind])) {
    let value = String(values?.[key] ?? "").trim();
    if (URL_FIELDS.has(key)) value = trimSlash(value);
    if (key === "handoffs") value = ["service", "contactCenter"].includes(value) ? value : null;
    keys.slice(0, -1).reduce((o, k) => (o[k] ??= {}), to)[keys.at(-1)] = value;
  }
}

/** The Dynamics 365 apps the connection's environments serve: Admin › Integrations › Modules can switch each off. */
export const ROLE_MODULES = Object.freeze({ service: "customerService", sales: "sales", contactCenter: "contactCenter" });

/** A Dynamics 365 connection with the environment of each app switched off left empty (`modules`: as integrations.json keeps them). */
export function withModules(values, modules) {
  const out = { ...values };
  for (const [role, id] of Object.entries(ROLE_MODULES)) if (modules?.[id]?.enabled === false) out[role] = "";
  return out;
}

/** What the deployment set (environment settings), before anything saved in the app. */
export const DEPLOYED_INTEGRATIONS = Object.freeze({ dynamics: integrationValues("dynamics"), fabric: integrationValues("fabric") });

/** What this start applied from the app's saved connections: per system, when and by whom it was saved (null: the deployment's). */
export const APPLIED_INTEGRATIONS = (() => {
  let saved = null;
  try {
    saved = JSON.parse(fs.readFileSync(INTEGRATIONS_FILE, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") console.warn(`[config] ${path.basename(INTEGRATIONS_FILE)} could not be read (${error.message}): the deployment's connections are used`);
  }
  const applied = {};
  for (const kind of Object.keys(INTEGRATION_PATHS)) {
    const own = saved?.version === 1 ? saved[kind] : null;
    if (!own?.values || typeof own.values !== "object") {
      applied[kind] = null;
      continue;
    }
    applyIntegration(kind, own.values);
    applied[kind] = { savedAt: own.savedAt ?? null, savedBy: own.savedBy ?? null, values: integrationValues(kind) };
    console.log(`[config] ${kind === "dynamics" ? "Dynamics 365" : "Microsoft Fabric"}: the connection set up in Admin › Integrations${own.savedBy ? ` by ${own.savedBy}` : ""}`);
  }
  // A Dynamics 365 app switched off in Admin › Integrations › Modules: its environment is left empty, so that part is off.
  const modules = saved?.version === 1 ? saved.modules : null;
  const off = Object.entries(ROLE_MODULES).filter(([role, id]) => modules?.[id]?.enabled === false && config.dynamics[role]);
  if (off.length) {
    applyIntegration("dynamics", withModules(integrationValues("dynamics"), modules));
    console.log(`[config] Dynamics 365: ${off.map(([role]) => ({ service: "Customer Service", sales: "Sales", contactCenter: "Contact Center" })[role]).join(", ")} switched off in Admin › Integrations › Modules`);
  }
  return Object.freeze(applied);
})();

/** The connections this start runs with (the deployment's or the saved ones, with the switched-off apps left empty). */
export const RUNNING_INTEGRATIONS = Object.freeze({ dynamics: Object.freeze(integrationValues("dynamics")), fabric: Object.freeze(integrationValues("fabric")) });

/** The showcase window of a hotel date ({ date, from, to } in minutes after midnight), or null. */
export const showcaseOf = (date) => config.showcase.find((day) => day.date === date) ?? null;

// ---- communications an administrator sets up in the app (Admin › Communications, server/routes/communications.js) ----
// Each channel's settings, with what the deployment set as the defaults: nothing changes until a Global Administrator
// saves. Saved values replace the deployment's in `config` as the app starts and again the moment they are saved (the
// services read `config` when they work; the few holding a client follow onCommunications). The keys and tokens the
// channels need (INFOBIP_API_KEY, INFOBIP_WEBHOOK_TOKEN, SMS_MC_API_KEY) are never here: a Global Administrator sets them
// in the app, kept in Azure Key Vault (server/secrets.js puts them into `config`), else they are the deployment's secrets.

const E164 = /^\+[1-9]\d{6,14}$/;
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@<>()",;:]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
// Azure's and Infobip's own hosts only: the app sends its identity's tokens (and Infobip's key) to these addresses.
const ACS_URL = /^https:\/\/[a-z0-9][a-z0-9-]*(\.[a-z0-9-]+)?\.communication\.azure\.com\/?$/i;
const AI_URL = /^https:\/\/[a-z0-9][a-z0-9-]*\.(cognitiveservices\.azure\.com|services\.ai\.azure\.com|openai\.azure\.com)\/?$/i;
const INFOBIP_URL = /^https:\/\/([a-z0-9-]+\.)*infobip\.com\/?$/i;
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const API_VERSION = /^\d{4}-\d{2}-\d{2}(-preview)?$/;
const VOICE = /^[a-z]{2,3}-[A-Z]{2,4}-[A-Za-z0-9]+(:[A-Za-z0-9]+)?$/;
const TEMPLATE = /^[a-z0-9_]{1,512}(:[A-Za-z]{2,3}(_[A-Za-z]{2,4})?)?$/;
const PARTNER = /^[a-z][a-z0-9-]{1,39}$/;
// The Communication Services resource's Azure Resource Manager ID, and an Event Grid Storage queue (Azure's own hosts:
// the app sends its identity's tokens there).
const ACS_RESOURCE = /^\/subscriptions\/[0-9a-f-]{36}\/resourceGroups\/[-\w.()]{1,90}\/providers\/Microsoft\.Communication\/communicationServices\/[A-Za-z0-9-]{1,63}$/i;
const QUEUE_URL = /^https:\/\/[a-z0-9]{3,24}\.queue\.core\.(windows\.net|chinacloudapi\.cn|usgovcloudapi\.net)\/[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){2,62}\/?$/;
const matches = (pattern) => (value) => pattern.test(value);
const matchesOrEmpty = (pattern) => (value) => value === "" || pattern.test(value);
const PHONE_RULE = [matchesOrEmpty(E164), "an international number in E.164 form, without spaces, e.g. +97444001234"];
const ADDRESS_RULE = [matchesOrEmpty(EMAIL), "an email address"];
const TEMPLATE_RULE = [matchesOrEmpty(TEMPLATE), "the template's name and language, e.g. stay_update:en_US"];
const QUEUE_RULE = [matchesOrEmpty(QUEUE_URL), "a Storage queue's URL, e.g. https://<account>.queue.core.windows.net/incoming-calls"];
const hostLabel = (url) => String(url ?? "").replace(/^https:\/\//i, "").split(".")[0].toLowerCase();
const digitsOf = (phone) => String(phone ?? "").replace(/\D/g, "");
const plus = (digits) => (digits ? `+${digits}` : "");
const differs = (values, defaults, keys) => keys.some((key) => JSON.stringify(values[key]) !== JSON.stringify(defaults[key]));
const REPLIES = [
  { value: "known", label: "People on file, and senders who proved who they are" },
  { value: "all", label: "Anyone (unknown senders prove who they are before it acts on a booking)" },
  { value: "off", label: "Nobody: people answer" },
];

/** A number field whose range takes in the deployment's own value (a default is always a valid value). */
function numberField(key, label, help, value, { min, max, unit, fallback }) {
  const deployed = Number.isFinite(value) ? value : fallback;
  return { key, label, help, type: "number", integer: Number.isInteger(deployed), min: Math.min(min, deployed), max: Math.max(max, deployed), unit, default: deployed };
}

const COMMS_GROUPS = new Map();

/**
 * One channel's settings group. `rules` check the form of what an administrator enters (the deployment's own values
 * stand as they are, whatever their form); `cross` checks the fields together.
 */
function channelGroup(name, { title, description, fields, rules = {}, cross = () => [] }) {
  const id = `comms.${name}`;
  const defaults = Object.fromEntries(fields.map((f) => [f.key, f.default]));
  const formErrors = (values) =>
    Object.entries(rules)
      .filter(([key, [ok]]) => values[key] !== defaults[key] && !ok(values[key]))
      .map(([key, [, help]]) => `${fields.find((f) => f.key === key).label}: ${help}`);
  const validate = (values) => {
    const errors = formErrors(values);
    return errors.length ? errors : cross(values, defaults);
  };
  const group = settings.define({ id, title, area: "Communications", tab: "card", description, read: "admin", apply: "live", fields, validate });
  COMMS_GROUPS.set(id, { name, title, rules, defaults });
  return group;
}

export const communications = Object.freeze({
  acs: channelGroup("acs", {
    title: "Communication Services resource",
    description: "The Azure Communication Services resource the calls, texts, WhatsApp messages and emails go through. Connect it above (read from Azure with the app's identity), or enter it here. Until it is set, nothing goes through ACS and the rest of the app works as usual.",
    fields: [
      { key: "resourceId", label: "Resource ID", type: "text", max: 320, placeholder: "/subscriptions/<id>/resourceGroups/<group>/providers/Microsoft.Communication/communicationServices/<name>", help: "The resource's ID (Overview › JSON view): the app reads its phone numbers, email domains and Event Grid routes through it. Empty: the app looks it up by its endpoint.", default: config.acs.resourceId },
      { key: "endpoint", label: "Endpoint", type: "text", placeholder: "https://<resource>.communication.azure.com", help: "The resource's Overview › Endpoint. The app's identity needs Contributor on the resource. Empty: Communication Services is not used.", default: config.acs.endpoint },
      { key: "immutableId", label: "Immutable ID", type: "text", max: 36, placeholder: "00000000-0000-0000-0000-000000000000", help: "The resource's immutableResourceId (Overview › JSON view): the app accepts call events and audio only with tokens for it. Another resource has its own.", default: config.acs.immutableId },
    ],
    rules: {
      resourceId: [matchesOrEmpty(ACS_RESOURCE), "the resource's ID: /subscriptions/<id>/resourceGroups/<group>/providers/Microsoft.Communication/communicationServices/<name>"],
      endpoint: [matchesOrEmpty(ACS_URL), "https://<resource>.communication.azure.com (the resource's Overview › Endpoint)"],
      immutableId: [matchesOrEmpty(GUID), "the resource's immutableResourceId, a GUID"],
    },
    cross: (v, d) => {
      if (!differs(v, d, ["resourceId", "endpoint", "immutableId"])) return [];
      const errors = [];
      const name = v.resourceId.split("/").at(-1).toLowerCase();
      if (v.resourceId && v.endpoint && name !== hostLabel(v.endpoint)) errors.push(`Endpoint: ${hostLabel(v.endpoint)} is not the endpoint of ${name} (its endpoint starts https://${name}.)`);
      if (v.endpoint && !v.immutableId) errors.push("Immutable ID: the app verifies every call's events and audio with it, so it cannot be empty while an endpoint is set");
      else if (v.endpoint && d.endpoint && d.immutableId && hostLabel(v.endpoint) !== hostLabel(d.endpoint) && v.immutableId === d.immutableId) errors.push(`${hostLabel(v.endpoint)} is another Communication Services resource: enter its own immutable ID too, or its calls' events and audio are refused`);
      return errors;
    },
  }),
  voice: channelGroup("voice", {
    title: "Voice calls",
    description: "Calls from and to the organisation's number, through the Communication Services resource above; Azure AI Voice Live is the agents' voice. The app reaches both with its own identity: no keys.",
    fields: [
      { key: "callerId", label: "Phone number calls come from", type: "text", max: 16, placeholder: "+97444001234", help: "A number of the resource that can place calls: choose it in Phone numbers above, or type it in E.164 form. Empty: the agents' calls are AI rehearsals. Texts and WhatsApp have their own numbers.", default: config.acs.callerId },
      numberField("maxCallSeconds", "Longest conversation with a caller", "A phone call with a guest or caller, or a lobby avatar conversation, ends after this long (the agents' own calls have their own limits).", config.maxCallSeconds, { min: 60, max: 3600, unit: "seconds", fallback: 600 }),
      numberField("callDelaySec", "Pause before a queued call", "With automatic hand-off on (Calls), a mission's call is placed this long after it is ready, so every console shows what comes next.", 6, { min: 0, max: 300, unit: "seconds", fallback: 6 }),
      // The deployment's own value (never one saved here: saving the defaults again would drop it, and VOICELIVE_ENDPOINT may be unset, see required()).
      { key: "voiceLiveEndpoint", label: "Azure AI Voice Live endpoint", type: "text", placeholder: "https://<resource>.cognitiveservices.azure.com", help: "The AI resource the real-time voice sessions connect to (calls, rehearsals and the lobby avatar); the app's identity needs Cognitive Services User on it. The text models keep their own.", default: trimSlash(env.VOICELIVE_ENDPOINT?.trim() ?? "") },
      { key: "model", label: "Real-time voice model", type: "text", max: 64, help: "The model the agents talk with, e.g. gpt-realtime-1.5.", default: config.voiceLive.model },
      { key: "apiVersion", label: "Voice Live API version", type: "text", max: 32, help: "e.g. 2026-06-01-preview.", default: config.voiceLive.apiVersion },
      { key: "transcribeModel", label: "Transcription model", type: "text", max: 64, help: "What the live transcripts are written with (the voice model hears the audio itself).", default: config.voiceLive.transcribeModel },
      { key: "voiceMultilingual", label: "Multilingual voice", type: "text", max: 64, help: "The voice for callers who speak Arabic and for the lobby avatar, which speaks every language. Each agent's own voice is set with the agent.", default: config.voiceLive.voiceArabic },
    ],
    rules: {
      callerId: PHONE_RULE,
      voiceLiveEndpoint: [matches(AI_URL), "https://<resource>.cognitiveservices.azure.com or https://<resource>.services.ai.azure.com"],
      model: [matches(MODEL), "a model or deployment name such as gpt-realtime-1.5"],
      apiVersion: [matches(API_VERSION), "a date such as 2026-06-01-preview"],
      transcribeModel: [matches(MODEL), "a model name such as gpt-4o-transcribe"],
      voiceMultilingual: [matches(VOICE), "an Azure AI Speech voice, e.g. en-US-EmmaMultilingualNeural"],
    },
  }),
  sms: channelGroup("sms", {
    title: "SMS",
    description: "Texts from the organisation's numbers: Azure Communication Services in its number's own country, Infobip everywhere else (Qatar included), or ACS Messaging Connect. Their API keys are set in the app (kept in Azure Key Vault) or in the deployment.",
    fields: [
      { key: "enabled", label: "Texts on", type: "toggle", help: "Off: nobody is texted, no text line is offered and the AI concierge answers no texts. The numbers stay here for when it is on again.", default: true },
      { key: "provider", label: "Texts go out through", type: "select", options: [{ value: "auto", label: "ACS in its number's country, Infobip everywhere else" }, { value: "acs", label: "Azure Communication Services only" }, { value: "infobip", label: "Infobip only" }], help: "A conversation stays on the line the person texted, while that line is in use.", default: config.sms.provider },
      { key: "from", label: "ACS SMS number", type: "text", max: 16, placeholder: "+18005550123", help: "An SMS-enabled number of the Communication Services resource (choose it in Phone numbers above, or type it in E.164 form): it texts its own country (a toll-free or 10DLC number: the US and Canada).", default: config.sms.from },
      { key: "countries", label: "Countries the ACS number texts", type: "tags", pattern: /^\+\d{1,4}$/, patternHelp: "a country code such as +1", placeholder: "+1", help: "Country codes such as +1: texts to other countries go through Infobip or Messaging Connect. Empty: every text is tried through ACS.", default: [...new Set(config.sms.countries)] },
      { key: "infobipSender", label: "Infobip SMS number", type: "text", max: 16, placeholder: "+97455501234", help: "The organisation's two-way Infobip number for the countries the ACS number cannot reach (the Infobip account is set below).", default: plus(config.infobip.smsSender) },
      { key: "mcFrom", label: "Messaging Connect number", type: "text", max: 16, help: "ACS Messaging Connect (preview): a partner's number in the resource that texts other countries; its API key is SMS_MC_API_KEY, set in the app (Key Vault) or in the deployment.", default: config.sms.messagingConnect.from },
      { key: "mcPartner", label: "Messaging Connect partner", type: "text", max: 40, help: "The partner that number belongs to, e.g. infobip.", default: config.sms.messagingConnect.partner },
      { key: "aiReplies", label: "The AI concierge answers texts from", type: "select", options: REPLIES, default: config.sms.aiReplies },
    ],
    rules: { from: PHONE_RULE, infobipSender: PHONE_RULE, mcFrom: PHONE_RULE, mcPartner: [matches(PARTNER), "the partner's short name, e.g. infobip"] },
    cross: (v, d) => {
      if (!v.enabled || !differs(v, d, ["enabled", "provider", "from", "countries", "infobipSender", "mcFrom"])) return [];
      const acs = v.from || v.mcFrom;
      if (v.provider === "acs" && !acs) return ["Texts through Azure Communication Services need the ACS SMS number (or the Messaging Connect number)"];
      if (v.provider === "infobip" && !v.infobipSender) return ["Texts through Infobip need the Infobip SMS number"];
      if (!acs && !v.infobipSender) return ["Texts are on but have no number to go out from: add one, or switch texts off"];
      if (v.provider !== "infobip" && v.from && v.countries.length && !v.countries.some((code) => v.from.startsWith(code))) return [`Countries the ACS number texts: an ACS number texts its own country, so the list needs the country code of ${v.from} (or leave it empty)`];
      return [];
    },
  }),
  whatsapp: channelGroup("whatsapp", {
    title: "WhatsApp",
    description: "WhatsApp Business on two lines: Azure Communication Services Advanced Messaging and the organisation's Infobip sender. Free-form messages within 24 hours of the person's last message, an approved template after that.",
    fields: [
      { key: "enabled", label: "WhatsApp on", type: "toggle", help: "Off: no WhatsApp message goes out, no WhatsApp line is offered and the AI concierge answers none. What is set here stays for when it is on again.", default: true },
      { key: "provider", label: "The line the organisation answers on", type: "select", options: [{ value: "", label: "Infobip when it is set up, otherwise ACS" }, { value: "infobip", label: "Infobip" }, { value: "acs", label: "Azure Communication Services" }], help: "A conversation stays on the line the person wrote to.", default: config.whatsapp.provider },
      { key: "number", label: "ACS WhatsApp number", type: "text", max: 16, placeholder: "+97444001234", help: "The number the resource's WhatsApp channel is registered with, in E.164 form.", default: config.whatsapp.number },
      { key: "channelId", label: "ACS channel registration ID", type: "text", max: 36, help: "The resource's WhatsApp channel (Advanced Messaging › Channels), a GUID: WhatsApp templates above checks it. Empty: learned from the first message that arrives.", default: config.whatsapp.channelId },
      { key: "template", label: "ACS template for later updates", type: "text", max: 120, placeholder: "stay_update:en_US", help: "An approved template (name:language) whose body takes the update as {{1}} (choose it in WhatsApp templates above): updates more than 24 hours after the person's last message go in it. Empty: they wait until the person writes.", default: config.whatsapp.template },
      { key: "infobipSender", label: "Infobip WhatsApp sender", type: "text", max: 16, placeholder: "+97455501234", help: "The organisation's dedicated WhatsApp sender at Infobip (the Infobip account is set below).", default: plus(config.infobip.whatsappSender) },
      { key: "infobipTemplate", label: "Preferred Infobip template", type: "text", max: 120, help: "The approved template (name:language) for updates after 24 hours. Empty: the best one that fits.", default: config.infobip.whatsappTemplate },
      { key: "aiReplies", label: "The AI concierge answers", type: "select", options: REPLIES, default: config.whatsapp.aiReplies },
    ],
    rules: { number: PHONE_RULE, channelId: [matchesOrEmpty(GUID), "the channel's registration ID, a GUID"], template: TEMPLATE_RULE, infobipSender: PHONE_RULE, infobipTemplate: TEMPLATE_RULE },
    cross: (v, d) => {
      if (!v.enabled || !differs(v, d, ["enabled", "provider", "number", "infobipSender"])) return [];
      if (v.provider === "acs" && !v.number) return ["The ACS line needs its WhatsApp number"];
      if (v.provider === "infobip" && !v.infobipSender) return ["The Infobip line needs its WhatsApp sender"];
      if (!v.number && !v.infobipSender) return ["WhatsApp is on but has no number: add the ACS WhatsApp number or the Infobip sender, or switch WhatsApp off"];
      return [];
    },
  }),
  email: channelGroup("email", {
    title: "Email",
    description: "The agents' emails: from a Microsoft 365 mailbox (Exchange Online through Microsoft Graph; the agents read its inbox too) or from an ACS Email sender address, and the footer each one carries. The app's identity sends: no passwords.",
    fields: [
      { key: "enabled", label: "Email on", type: "toggle", help: "Off: the agents send no email (each stays a preview) and no mailbox is read. The addresses stay here for when it is on again.", default: true },
      { key: "sender", label: "ACS Email sender address", type: "text", max: 254, placeholder: "DoNotReply@<domain>.azurecomm.net", help: "A MailFrom address of an email domain linked to the resource (choose it in Email above); its display name is set on that address in Azure. With a mailbox below, the mailbox sends instead.", default: config.email.sender },
      { key: "mailbox", label: "Microsoft 365 mailbox", type: "text", max: 254, placeholder: "agents@contoso.com", help: "Set, every email goes out from it and the agents read its inbox; Exchange Online must allow this app on it (scripts/m365-mail-grant.ps1). Empty: ACS Email only.", default: config.email.mailbox },
      { key: "replyTo", label: "Reply-to address", type: "text", max: 254, help: "Where replies go, when not to the address the email came from.", default: config.email.replyTo },
      { key: "demoInbox", label: "Inbox for people without an address", type: "text", max: 254, help: "Agent emails to people with no real address on file are delivered here, each saying who it was meant for. Empty: those stay previews.", default: config.email.demoInbox },
      numberField("limitPerMinute", "ACS Email: emails a minute", "The email domain's sending limit (an Azure-managed domain 5 a minute and 10 an hour, a custom domain 30 and 100, unless Azure raised them): beyond it, emails wait in the outbox.", config.email.limitPerMinute, { min: 1, max: 1000, unit: "emails", fallback: 5 }),
      numberField("limitPerHour", "ACS Email: emails an hour", "The same domain's limit for an hour.", config.email.limitPerHour, { min: 1, max: 100_000, unit: "emails", fallback: 10 }),
      numberField("exchangeLimitPerMinute", "Exchange Online: emails a minute", "Exchange Online allows 30 a minute per mailbox (and 10,000 recipients a day): beyond the limit, emails wait in the outbox.", config.email.exchangeLimitPerMinute, { min: 1, max: 1000, unit: "emails", fallback: 30 }),
      numberField("exchangeLimitPerHour", "Exchange Online: emails an hour", "The mailbox's limit for an hour.", config.email.exchangeLimitPerHour, { min: 1, max: 100_000, unit: "emails", fallback: 300 }),
      {
        key: "footer",
        label: "Footer",
        type: "template",
        max: 600,
        rows: 3,
        placeholders: ["agent", "title", "department", "organisation"],
        placeholderHelp: { agent: "The agent's name", title: "The agent's title", department: "The agent's department", organisation: "The organisation's name (Admin › Branding)" },
        sample: { agent: config.hotel.agentName, title: "Guest Concierge Agent", department: "Guest Services", organisation: config.hotel.name },
        help: "The line at the foot of every agent email: where the organisation is and what it promises (line breaks are kept). Keep {{agent}}: every email says which AI agent sent it. Until it changes, an email's plain-text copy keeps its own shorter line.",
        default: config.email.footer,
      },
      { key: "footerReference", label: "Line for a mission's reference", type: "template", max: 300, rows: 2, placeholders: ["reference"], placeholderHelp: { reference: "The mission's reference, e.g. WF-1A2B3C" }, sample: { reference: "WF-1A2B3C" }, help: "Added under the footer of an email that belongs to a mission: a reply that keeps the reference reaches it. Empty: no such line.", default: config.email.footerReference },
    ],
    rules: { sender: ADDRESS_RULE, mailbox: ADDRESS_RULE, replyTo: ADDRESS_RULE, demoInbox: ADDRESS_RULE },
    cross: (v, d) => {
      const errors = [];
      const uses = (text, name) => new RegExp(`\\{\\{\\s*${name}\\s*\\}\\}`).test(text);
      if (v.enabled && differs(v, d, ["enabled", "sender", "mailbox"]) && !v.sender && !v.mailbox) errors.push("Email is on but has nothing to send from: add the ACS Email sender address or the Microsoft 365 mailbox, or switch email off");
      if (differs(v, d, ["limitPerMinute", "limitPerHour"]) && v.limitPerHour < v.limitPerMinute) errors.push("ACS Email: the hourly limit is at least the minute's");
      if (differs(v, d, ["exchangeLimitPerMinute", "exchangeLimitPerHour"]) && v.exchangeLimitPerHour < v.exchangeLimitPerMinute) errors.push("Exchange Online: the hourly limit is at least the minute's");
      if (differs(v, d, ["footer"]) && !uses(v.footer, "agent")) errors.push("Footer: keep {{agent}}: every email says which AI agent sent it");
      if (differs(v, d, ["footerReference"]) && v.footerReference && !uses(v.footerReference, "reference")) errors.push("Line for a mission's reference: keep {{reference}} in it, or leave it empty for none");
      return errors;
    },
  }),
  events: channelGroup("events", {
    title: "Incoming events",
    description: "Event Grid puts the resource's incoming calls, texts, WhatsApp messages and delivery reports on these Storage queues, and the app reads them with its own identity (Storage Queue Data Message Processor). Incoming events above checks the routes and creates the missing ones.",
    fields: [
      { key: "callsQueue", label: "Incoming calls", type: "text", max: 200, placeholder: "https://<account>.queue.core.windows.net/incoming-calls", help: "IncomingCall events: the AI concierge answers the resource's numbers. Empty: nobody answers them.", default: env.INCOMING_CALLS_QUEUE?.trim() || "" },
      { key: "smsQueue", label: "Texts received and delivery reports", type: "text", max: 200, placeholder: "https://<account>.queue.core.windows.net/sms-events", help: "SMSReceived and SMSDeliveryReportReceived events. Empty: replies to ACS texts are not read.", default: env.SMS_EVENTS_QUEUE?.trim() || "" },
      { key: "whatsappQueue", label: "WhatsApp messages and their status", type: "text", max: 200, placeholder: "https://<account>.queue.core.windows.net/whatsapp-events", help: "Advanced Messaging events of the ACS WhatsApp line (Infobip's arrive on its webhook). Empty: incoming ACS WhatsApp messages are not read.", default: env.WHATSAPP_EVENTS_QUEUE?.trim() || "" },
      { key: "emailQueue", label: "Email delivery reports", type: "text", max: 200, placeholder: "https://<account>.queue.core.windows.net/email-events", help: "Whether each ACS email was delivered, bounced or suppressed. Empty: an email shows what ACS Email accepted.", default: env.EMAIL_EVENTS_QUEUE?.trim() || "" },
    ],
    rules: { callsQueue: QUEUE_RULE, smsQueue: QUEUE_RULE, whatsappQueue: QUEUE_RULE, emailQueue: QUEUE_RULE },
    cross: (v, d) => {
      const keys = ["callsQueue", "smsQueue", "whatsappQueue", "emailQueue"];
      const set = keys.map((k) => trimSlash(v[k]).toLowerCase()).filter(Boolean);
      return differs(v, d, keys) && new Set(set).size < set.length ? ["Each kind of event needs its own queue: the app that reads one removes every event on it"] : [];
    },
  }),
  infobip: channelGroup("infobip", {
    title: "Infobip",
    description: "The messaging partner's account, shared by WhatsApp and SMS (their numbers are set above). Its API key and webhook token (INFOBIP_API_KEY, INFOBIP_WEBHOOK_TOKEN) are set in the app, kept in Azure Key Vault, or are the deployment's secrets.",
    fields: [
      { key: "baseUrl", label: "Infobip API base URL", type: "text", placeholder: "https://<id>.api.infobip.com", help: "The account's own address (Infobip portal › Developers › API keys). The API key is only ever sent to infobip.com.", default: config.infobip.baseUrl },
      { key: "forwarding", label: "Point the senders at this app", type: "toggle", help: "The app sets the Infobip senders' incoming messages (WhatsApp and SMS) to arrive on its webhooks. Off: Infobip keeps what it is set to.", default: config.infobip.forwarding },
    ],
    rules: { baseUrl: [matchesOrEmpty(INFOBIP_URL), "the account's https://<id>.api.infobip.com"] },
  }),
});

/**
 * Puts a channel's settings into `config`, in the shapes the services read. A channel switched off keeps no number or
 * address in `config` and its AI concierge answers nobody: everything that uses it works as if none were set up.
 */
export function applyCommunications(id, v, to = config) {
  if (id === "comms.acs") {
    Object.assign(to.acs, { resourceId: v.resourceId, endpoint: trimSlash(v.endpoint), immutableId: v.immutableId });
  } else if (id === "comms.voice") {
    to.acs.callerId = v.callerId;
    Object.assign(to.voiceLive, { endpoint: trimSlash(v.voiceLiveEndpoint), model: v.model, apiVersion: v.apiVersion, transcribeModel: v.transcribeModel, voiceArabic: v.voiceMultilingual });
    to.maxCallSeconds = v.maxCallSeconds;
  } else if (id === "comms.events") {
    // Only the hosted app reads the queues (a copy on a laptop would take the live events away from it).
    const live = (url) => (to.hosted ? trimSlash(url) : "");
    to.inbound.eventsQueue = live(v.callsQueue);
    to.sms.eventsQueue = live(v.smsQueue);
    to.whatsapp.eventsQueue = live(v.whatsappQueue);
    to.email.eventsQueue = live(v.emailQueue);
  } else if (id === "comms.sms") {
    const on = v.enabled;
    const acs = on && v.provider !== "infobip";
    Object.assign(to.sms, { enabled: on, provider: v.provider, from: acs ? v.from : "", countries: [...v.countries], aiReplies: on ? v.aiReplies : "off" });
    Object.assign(to.sms.messagingConnect, { from: acs ? v.mcFrom : "", partner: v.mcPartner });
    to.infobip.smsSender = on && v.provider !== "acs" ? digitsOf(v.infobipSender) : "";
  } else if (id === "comms.whatsapp") {
    const on = v.enabled;
    Object.assign(to.whatsapp, { enabled: on, provider: v.provider, number: on ? v.number : "", channelId: on ? v.channelId : "", template: v.template, aiReplies: on ? v.aiReplies : "off" });
    Object.assign(to.infobip, { whatsappSender: on ? digitsOf(v.infobipSender) : "", whatsappTemplate: v.infobipTemplate });
  } else if (id === "comms.email") {
    const on = v.enabled;
    const { replyTo, demoInbox, limitPerMinute, limitPerHour, exchangeLimitPerMinute, exchangeLimitPerHour, footer, footerReference } = v;
    Object.assign(to.email, { enabled: on, sender: on ? v.sender : "", mailbox: on ? v.mailbox : "", replyTo, demoInbox, limitPerMinute, limitPerHour, exchangeLimitPerMinute, exchangeLimitPerHour, footer, footerReference });
  } else if (id === "comms.infobip") {
    Object.assign(to.infobip, { baseUrl: trimSlash(v.baseUrl), forwarding: v.forwarding });
  }
}

/** Whether a value is one the field takes (the settings' own checks, for values read straight from the file). */
function fits(f, v, rule) {
  if (f.type === "toggle") return typeof v === "boolean";
  if (f.type === "select") return f.options.some((o) => o.value === v);
  if (f.type === "number") return Number.isFinite(v) && (!f.integer || Number.isInteger(v)) && v >= f.min && v <= f.max;
  if (f.type === "tags") return Array.isArray(v) && v.length <= 60 && v.every((t) => typeof t === "string" && f.pattern.test(t));
  return typeof v === "string" && v.length <= (f.max ?? 200) && (!rule || rule(v));
}

/**
 * A channel's values as `config` takes them, each checked as Admin › Communications checks it (else the deployment's):
 * the settings file read before the app starts, and every save. A damaged file puts nothing odd into `config`.
 */
function checkedValues(id, values) {
  const { rules, defaults } = COMMS_GROUPS.get(id);
  const checked = { ...defaults };
  for (const f of settings.group(id).fields) {
    const v = values?.[f.key];
    if (v !== undefined && fits(f, v, v === defaults[f.key] ? null : rules[f.key]?.[0])) checked[f.key] = v;
  }
  return checked;
}

// The email footer as the code words it: until an administrator words it, an email's plain-text copy keeps its own line.
export const DEFAULT_EMAIL_FOOTER = config.email.footer;

// Communication Services is optional: until a resource is connected, whatever would use it says so, and where to fix it.
export const ACS_SETUP = "Set up Azure Communication Services in Admin › Communications";
/** Null while a Communication Services resource is connected; otherwise why ACS can't be used, and where to set it up. */
export const acsMissing = () => (config.acs.endpoint ? null : `no Communication Services resource is connected (${ACS_SETUP})`);

const savedChannels = [];
for (const [id, { title }] of COMMS_GROUPS) {
  const saved = savedValuesSync(id);
  applyCommunications(id, checkedValues(id, saved));
  if (Object.keys(saved).length) savedChannels.push(title);
}
if (savedChannels.length) console.log(`[config] ${savedChannels.join(", ")}: the settings saved in Admin › Communications`);

const communicationsChanged = new EventEmitter().setMaxListeners(0);
settings.on("change", ({ id, values }) => {
  if (!COMMS_GROUPS.has(id)) return;
  applyCommunications(id, checkedValues(id, values));
  communicationsChanged.emit("change", { channel: COMMS_GROUPS.get(id).name, id });
});

/** Runs `listener({ channel, id })` after a channel's settings changed (Admin › Communications): `config` has them already. */
export const onCommunications = (listener) => void communicationsChanged.on("change", listener);
/** A channel's keys changed (set in the app, kept in Key Vault: server/secrets.js has put them into `config`): its services follow. */
export const communicationsKeysChanged = (channel) => void communicationsChanged.emit("change", { channel, id: `comms.${channel}` });
await import("./platform-config.js").then(({ applyPlatformConfig }) => applyPlatformConfig(config));
await import("./teams-settings.js").then(({ applyTeamsSettings }) => applyTeamsSettings(config));
