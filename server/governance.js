import { config } from "./config.js";
import { telemetry } from "./telemetry.js";
import { estate } from "./estate.js";
import { cloudHealth } from "./cloud-health.js";
import { autonomy } from "./autonomy.js";
import { workflows } from "./workflows.js";
import { dynamics } from "./dynamics.js";
import { mailer } from "./mailer.js";
import { whatsapp } from "./whatsapp.js";
import { sms } from "./sms.js";
import { AGENTS, CONTACTS } from "./personas.js";
import { industry } from "./industry.js";

/**
 * The Trust center: who is signed in, how the app's identity reaches every service, the Responsible AI controls in
 * force, where each kind of data lives, the models in use, and one audit trail of what the agents did.
 */

const CLAIM = {
  oid: ["http://schemas.microsoft.com/identity/claims/objectidentifier", "oid"],
  tid: ["http://schemas.microsoft.com/identity/claims/tenantid", "tid"],
  name: ["name"],
  groups: ["groups", "http://schemas.microsoft.com/ws/2008/06/identity/claims/groups"],
};
const OBJECT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Whether Container Apps authentication stands in front of the app: only then are its principal headers real (it strips
 * the ones a client sends). The hosted address alone is not enough: without sign-in nothing would strip forged ones.
 */
export const easyAuthInFront = () => Boolean(config.publicHost && config.access.signIn);

/**
 * The signed-in person from the Container Apps authentication headers: their account name, display name, Microsoft
 * Entra object ID and tenant, and the security groups their sign-in carried (the app registration's groups claim; null
 * without it, or when they are in too many groups for the token and Microsoft Graph has to be asked). Easy Auth strips
 * these headers from what a client sends, so they count only behind the hosted ingress (server/access.js).
 */
export function signedInUser(req) {
  const upn = req.get("x-ms-client-principal-name");
  if (!upn) return { signedIn: false };
  let claims = [];
  try {
    claims = JSON.parse(Buffer.from(req.get("x-ms-client-principal") ?? "", "base64").toString("utf8"))?.claims ?? [];
  } catch {
    // An unreadable principal still has its user name.
  }
  const all = (kind) => claims.filter((c) => CLAIM[kind].includes(c?.typ)).map((c) => String(c.val ?? ""));
  const first = (kind) => all(kind)[0] || null;
  const oid = [first("oid"), req.get("x-ms-client-principal-id")].find((v) => OBJECT_ID.test(v ?? "")) ?? null;
  const tid = first("tid");
  // Too many groups for the token: Entra leaves a pointer (_claim_names) instead of the list.
  const overage = claims.some((c) => (c?.typ === "_claim_names" && /"groups"/.test(String(c.val))) || (c?.typ === "hasgroups" && String(c.val) === "true"));
  const groups = all("groups").filter((g) => OBJECT_ID.test(g)).map((g) => g.toLowerCase());
  const carried = !overage && claims.some((c) => CLAIM.groups.includes(c?.typ));
  return {
    signedIn: true,
    name: first("name") ?? upn,
    upn,
    oid: oid?.toLowerCase() ?? null,
    tenantId: OBJECT_ID.test(tid ?? "") ? tid.toLowerCase() : null,
    groups: carried ? [...new Set(groups)] : null,
    provider: req.get("x-ms-client-principal-idp") === "aad" ? "Microsoft Entra ID" : (req.get("x-ms-client-principal-idp") ?? "Microsoft Entra ID"),
  };
}

/** Who is signed in, for the screens: the name and account only (their groups stay on the server). */
export function signedInSummary(req) {
  const { signedIn, name = null, upn = null, provider = null } = easyAuthInFront() ? signedInUser(req) : { signedIn: false };
  return signedIn ? { signedIn, name, upn, provider } : { signedIn: false };
}

// The app identity's access to each service: the grants the deployment makes (infra/app.bicep and the setup scripts),
// on the resources the app really uses. Where Azure Resource Graph shows the identity's role assignments, those are shown.
const SERVICES = [
  { service: "Azure Communication Services", keys: ["acs"], label: () => firstLabel(config.acs.endpoint), grant: "Contributor", plane: "Azure RBAC", use: "Calls, SMS, WhatsApp, email", note: "Broad role: a custom role with only the data actions is the production target", telemetry: ["acs-calls", "acs-sms", "acs-whatsapp", "acs-email"] },
  { service: "Microsoft Foundry (Voice Live, Document Intelligence)", keys: ["foundry"], label: () => firstLabel(config.voiceLive.endpoint), grant: "Cognitive Services User", plane: "Azure RBAC", use: "Real-time voice, avatar, passport reading", telemetry: ["voicelive", "docintel", "speech"] },
  { service: "Azure OpenAI", keys: ["openai"], label: () => firstLabel(config.embeddings.endpoint), grant: "Cognitive Services OpenAI User", plane: "Azure RBAC", use: "Summaries, triage, drafts, embeddings", telemetry: ["openai", "embeddings"] },
  { service: "Azure AI Search", keys: ["search"], label: () => firstLabel(config.search.endpoint), grant: "Search Index Data Contributor · Search Service Contributor", plane: "Azure RBAC", use: "Knowledge and customer profiles (RAG)", telemetry: ["search"] },
  { service: "Azure Storage queues", keys: ["queues"], label: queuesLabel, grant: "Storage Queue Data Message Processor · Reader", plane: "Azure RBAC (queue scope)", use: "Incoming calls, SMS and WhatsApp events", telemetry: ["queues"] },
  { service: "Azure SQL Database", keys: ["sql"], label: () => config.designer.sqlDatabase || null, grant: "db_datareader · db_datawriter · db_ddladmin", plane: "Database roles (Entra user)", use: "Designer scenarios, agents, contacts, customers", telemetry: ["sql"], rbac: false },
  { service: "Azure Maps", keys: ["maps"], label: () => (config.maps.clientId ? "Azure Maps account (keys disabled)" : null), grant: "Azure Maps Data Reader", plane: "Azure RBAC (account scope)", use: "The Live Operations map: the browser gets a short-lived token from the app", telemetry: [] },
  { service: "Dynamics 365 (Dataverse)", keys: [], label: dynamicsLabel, grant: "Application user with least-privilege security roles", plane: "Dataverse security", use: "Bookings, cases, timelines, hand-offs", telemetry: ["d365-sales", "d365-service", "d365-cc"] },
  { service: "Microsoft 365 (Exchange Online)", keys: [], label: () => config.email.mailbox || null, grant: "RBAC for Applications: Mail.Send scoped to the agents' mailbox", plane: "Exchange RBAC", use: "Email from the organisation's mailbox", telemetry: ["m365"] },
  { service: "Microsoft Fabric", keys: [], label: () => (fabricConnected() ? `Eventhouse ${config.fabric.database}` : null), grant: "Workspace access with Microsoft Entra ID", plane: "Fabric workspace", use: "Streaming every event, 90-day history", telemetry: ["fabric-ingest", "fabric-query"] },
  { service: "Microsoft Graph (Entra ID directory)", keys: [], label: () => "Users and groups", grant: "User.Read.All · GroupMember.Read.All (application, read-only)", plane: "Microsoft Graph app roles", use: "Access management: people, groups and memberships; the signed-in person's photo and job title; live group membership for group roles", note: "Granted once by a Global Administrator (scripts/graph-directory-grant.ps1); until then Access management uses its directory snapshot and the account menu shows initials", telemetry: [] },
  { service: "Azure Monitor · Resource Health", keys: [], label: monitorLabel, grant: "Monitoring Reader (read-only)", plane: "Azure RBAC", use: "Metrics, Resource Health, alert rules and fired alerts on the Live architecture and in Monitoring & alerts", telemetry: ["arm"], monitor: true },
  { service: "Azure Container Registry", keys: ["acr"], label: () => null, grant: "AcrPull", plane: "Azure RBAC", use: "Pulling the app image", telemetry: [] },
];
const NOT_SET_UP = "Not set up";
const hostOf = (url) => {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
};
const firstLabel = (url) => hostOf(url).split(".")[0] || null;
const fabricConnected = () => Boolean(config.fabric.queryUri && config.fabric.database);
const eventQueues = () => [config.inbound.eventsQueue, config.sms.eventsQueue, config.whatsapp.eventsQueue].filter(Boolean);
const queuesText = (account) => `${account} · ${eventQueues().length} queue${eventQueues().length === 1 ? "" : "s"}`;
function queuesLabel() {
  return eventQueues().length ? queuesText(hostOf(eventQueues()[0]).split(".")[0]) : null;
}
function dynamicsLabel() {
  const roles = [config.dynamics.sales && "Sales", config.dynamics.service && "Customer Service", config.dynamics.contactCenter && "Contact Center"].filter(Boolean);
  return roles.length ? roles.join(" · ") : null;
}
function monitorLabel() {
  const groups = cloudHealth.groups();
  if (!cloudHealth.summary().watching) return null;
  return groups.length ? `${groups.length === 1 ? "The deployment's resource group" : `The deployment's ${groups.length} resource groups`} (${groups.map((g) => g.resourceGroup).join(", ")})` : "The resources found in Azure";
}

/** Each service, the resource it is on and the identity's grant there (Azure's own role assignments when it showed them). */
function accessRows() {
  const assignments = cloudHealth.roleAssignments()?.items ?? null;
  const rows = [];
  const foundryId = cloudHealth.info("foundry")?.id ?? null;
  for (const s of SERVICES) {
    const resources = s.keys.map((k) => cloudHealth.info(k)).filter(Boolean);
    // One AI resource serving the voice and the models: one row.
    if (s.keys[0] === "openai" && resources[0] && resources[0].id === foundryId) continue;
    let resource = resources.length ? resources.map((r) => r.name).join(" · ") : s.label();
    if (s.keys[0] === "queues" && resources.length && eventQueues().length) resource = queuesText(resources[0].name);
    let service = s.service;
    let grant = s.grant;
    let plane = s.plane;
    if (s.keys[0] === "foundry" && cloudHealth.info("openai")?.id === foundryId && foundryId) {
      service = "Microsoft Foundry (Voice Live, models, Document Intelligence)";
      grant = "Cognitive Services User · Cognitive Services OpenAI User";
    }
    if (assignments && s.rbac !== false) {
      const own = s.monitor
        ? assignments.filter((a) => /^(Monitoring Reader|Reader)$/.test(a.role))
        : assignments.filter((a) => resources.some((r) => a.scope.toLowerCase().startsWith(r.id.toLowerCase())));
      if (own.length) {
        grant = [...new Set(own.map((a) => a.role))].join(" · ");
        plane = s.monitor ? "Azure RBAC" : own.every((a) => resources.some((r) => a.scope.toLowerCase() === r.id.toLowerCase())) ? "Azure RBAC" : s.plane;
      }
    }
    rows.push({ service, resource: resource || NOT_SET_UP, grant, plane, use: s.use, ...(s.note ? { note: s.note } : {}), telemetry: s.telemetry, setUp: Boolean(resource) });
  }
  return rows;
}

// What each part of the estate holds (by its node on the Live architecture).
const DATA_HELD = {
  app: "Conversations, recordings, missions (Azure Files)",
  files: "Conversations, recordings, missions",
  voicelive: "Prompts and audio in flight (not stored)",
  openai: "Prompts in flight (not stored)",
  embeddings: "Text in flight (not stored)",
  search: "Knowledge and customer profiles",
  sql: "Designer: scenarios, agents, contacts",
  eventgrid: "Event notifications (minutes)",
  "acs-calls": "Call and message routing",
  fabric: "Event history (90 days)",
};

function residency() {
  const groups = new Map();
  for (const n of estate.topology.nodes.filter((x) => x.zone !== "edge" && x.resource)) {
    const region = n.region || "Region not read from Azure yet";
    if (!groups.has(region)) groups.set(region, []);
    groups.get(region).push({ name: n.label, resource: n.resource ?? null, sku: n.sku ?? null, data: DATA_HELD[n.id] ?? null, kind: n.kind });
  }
  return [...groups.entries()].map(([region, items]) => ({ region, items })).sort((a, b) => b.items.length - a.items.length);
}

/** Production advice for where the estate runs (the Dynamics 365 one only while an environment is outside the UAE). */
function recommendations() {
  const dynamicsAway = estate.topology.nodes.filter((n) => n.kind === "d365" && n.region && n.region !== "UAE");
  return [
    "Production in Qatar: run the app, Azure SQL and Azure AI Search in Qatar Central or UAE North, next to the customers' data.",
    "Use data-zone or regional model deployments (for example gpt-realtime-1.5-datazone) so prompts stay in the chosen geography.",
    ...(dynamicsAway.length ? [`Provision Dynamics 365 in the UAE geography (crm15.dynamics.com) instead of ${[...new Set(dynamicsAway.map((n) => n.region))].join(" and ")}.`] : []),
    "Private endpoints for SQL, Search, Storage and Foundry, with the Container Apps environment in a virtual network.",
  ];
}

function controls() {
  const policy = autonomy.policy;
  return [
    { id: "disclosure", label: "AI disclosure", status: "on", detail: "Every agent says it is an AI and that the call is recorded in its first sentence; the lobby avatar shows it on screen." },
    { id: "human", label: "Human in the loop", status: "on", detail: `Spend above QAR ${config.finance.approvalThreshold.toLocaleString("en-US")} needs a manager's approval; anything the agents cannot resolve goes to a person with full context.` },
    { id: "autonomy", label: "Autonomy policy", status: policy.enabled ? "on" : "shadow", detail: policy.enabled ? `Agents act on their own above ${Math.round(policy.minConfidence * 100)}% confidence and up to QAR ${policy.spendLimitQar.toLocaleString("en-US")}, at most ${policy.maxPerHour} actions an hour; above the limit a manager approves.` : "Shadow mode: the agents record what they would do; a person switches autonomy on in Autonomous operations." },
    { id: "grounding", label: "Grounded answers", status: "on", detail: "Knowledge answers come from Azure AI Search with their sources; prices, availability and bookings come from tools, never from the model's memory." },
    { id: "filters", label: "Content filtering", status: "on", detail: "Microsoft Foundry's default content filters (hate, sexual, violence, self-harm) apply to every model deployment." },
    { id: "privacy", label: "Privacy by design", status: "on", detail: "Phone numbers are masked in Dynamics 365; passport images are never stored (only type, country, expiry month and last digits); agent memories drop phone numbers and email addresses." },
    { id: "keyless", label: "Keyless identity", status: "on", detail: "No API keys or passwords in the app: every service is called with a Microsoft Entra ID token of the app's managed identity." },
    { id: "observability", label: "Observability", status: "on", detail: "Every integration call is timed and counted, Azure Monitor metrics are read live, and every event is kept in Microsoft Fabric for 90 days." },
  ];
}

function models(snapshot) {
  const t = (key) => snapshot.services[key]?.today ?? {};
  const tokens = (key) => (t(key).tokensIn ?? 0) + (t(key).tokensOut ?? 0);
  // Each model's region is its resource's, as Azure reports it (unknown until Azure has been read).
  const region = (nodeId) => estate.topology.nodes.find((n) => n.id === nodeId)?.region ?? null;
  return [
    { role: "Voice agents and avatar", model: config.voiceLive.model, service: "Voice Live API · Microsoft Foundry", region: region("voicelive"), calls: t("voicelive").calls ?? 0, tokens: tokens("voicelive") },
    { role: "Live transcripts", model: config.voiceLive.transcribeModel, service: "Voice Live API", region: region("voicelive"), calls: null, tokens: null },
    { role: "Summaries, triage and drafts", model: config.chat.deployment || "not configured", service: "Azure OpenAI", region: region("openai"), calls: t("openai").calls ?? 0, tokens: tokens("openai") },
    { role: "Knowledge retrieval", model: config.embeddings.deployment, service: "Azure OpenAI embeddings · Azure AI Search", region: region("embeddings"), calls: t("embeddings").calls ?? 0, tokens: tokens("embeddings") },
    { role: "Passport reading", model: "prebuilt-idDocument", service: "Azure Document Intelligence", region: region("docintel"), calls: t("docintel").calls ?? 0, tokens: null },
  ];
}

const actorName = (key, w) => (key === "booking" ? "Booking system" : key?.startsWith("human:") ? (CONTACTS[key.slice(6)]?.name ?? "A person") : (AGENTS[key]?.name ?? AGENTS[w?.lead]?.name ?? "Agent"));
const MODE = { auto: "Acted", approval: "Asked approval", notify: "Flagged", shadow: "Would act", manual: "Acted on request", deferred: "Deferred" };

function auditTrail() {
  const items = [];
  for (const w of workflows.list())
    for (const s of w.steps)
      if (s.at && ["done", "failed", "running", "waiting"].includes(s.status))
        items.push({ at: s.at, category: "mission", actor: actorName(s.actor, w), action: s.title, detail: s.detail ?? "", system: "Mission engine", ref: w.id, outcome: s.status });
  for (const d of autonomy.view().decisions)
    items.push({ at: d.at, category: "decision", actor: d.agentName, action: `${MODE[d.mode] ?? d.mode}: ${d.title}`, detail: d.reason ?? "", system: "Autonomy policy", ref: d.missionId ?? d.id, outcome: d.status });
  const dynamicsActor = { notes: "Hotel team", "handoff-closed": "Hotel team", reconcile: "Platform" };
  for (const e of dynamics.status().events ?? []) items.push({ at: e.at, category: "dynamics", actor: dynamicsActor[e.kind] ?? "AI agents", action: e.text, detail: "", system: e.label ?? "Dynamics 365", ref: null, url: e.url ?? null, outcome: e.kind });
  for (const m of mailer.list().slice(0, 100)) items.push({ at: m.createdAt, category: "message", actor: AGENTS[m.agentKey]?.name ?? "Agent", action: `Email to ${m.to?.name ?? "a recipient"}: ${m.subject ?? ""}`, detail: "", system: m.transport === "exchange" ? "Microsoft 365" : "Azure Communication Services", ref: m.id, outcome: m.status });
  for (const [channel, list] of [["WhatsApp", whatsapp.list()], ["SMS", sms.list()]])
    for (const m of list.slice(0, 100).filter((x) => x.author === "ai"))
      items.push({ at: m.createdAt, category: "message", actor: AGENTS[m.agentKey]?.name ?? "Agent", action: `${channel} to ${m.name ?? "a guest"}`, detail: "", system: m.via === "infobip" || m.transport === "infobip" ? "Infobip" : "Azure Communication Services", ref: m.id, outcome: m.status });
  return items.filter((x) => x.at).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 400);
}

export function governanceView(req) {
  const snapshot = telemetry.snapshot();
  const audit = auditTrail();
  const dayAgo = Date.now() - 86_400_000;
  const access = accessRows();
  const assignments = cloudHealth.roleAssignments();
  const identity = cloudHealth.identity();
  const clientId = process.env.AZURE_CLIENT_ID?.trim() || null;
  return {
    user: signedInSummary(req),
    // The identity the app reaches every service with: its managed identity as Azure knows it (its client ID until then).
    app: { identity: identity?.name ?? (clientId ? `Managed identity ${clientId}` : "The Azure sign-in on this computer"), type: identity || clientId ? "User-assigned managed identity" : "Developer sign-in", principalId: identity?.principalId ?? null, clientId, edition: industry.active().name, hosted: config.hosted },
    access: access.map(({ telemetry: keys, ...a }) => ({ ...a, callsToday: keys.reduce((sum, k) => sum + (snapshot.services[k]?.today?.calls ?? 0), 0) })),
    // When Azure last showed the identity's role assignments (null: the grants are the ones the deployment makes).
    accessVerifiedAt: assignments?.at?.slice(0, 10) ?? null,
    controls: controls(),
    residency: residency(),
    recommendations: recommendations(),
    models: models(snapshot),
    audit,
    summary: {
      services: access.filter((a) => a.setUp).length,
      secrets: 0,
      approvalAboveQar: config.finance.approvalThreshold,
      autonomy: autonomy.policy.enabled ? "on" : "shadow",
      audit24h: audit.filter((x) => Date.parse(x.at) > dayAgo).length,
      regions: residency().length,
      tokensToday: snapshot.totals.tokensToday,
    },
  };
}
