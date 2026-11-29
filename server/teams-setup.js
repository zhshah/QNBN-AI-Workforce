import { createHash } from "node:crypto";
import { ClientSecretCredential, ManagedIdentityCredential } from "@azure/identity";
import { config } from "./config.js";
import { getToken } from "./azure.js";
import { crestPng } from "./agent-crest.js";
import { secretSource, secretValue } from "./secrets.js";
import { encodePng } from "./teams-package.js";
import { GUID } from "./teams-settings.js";

/**
 * Admin › Microsoft Teams, behind the settings: the bot's sign-in (the app's managed identity, another managed identity,
 * or a single-tenant app registration whose secret is TEAMS_BOT_SECRET: set in the app, kept in Key Vault, or the
 * deployment's), and the checks a Global
 * Administrator runs. "Check the bot" asks the Bot Framework for the bot's token and reads the Azure Bot resource with
 * the app's own identity (Azure Resource Manager): its messaging endpoint, app ID, type, tenant and Microsoft Teams
 * channel. The endpoint is fixed the same way when the identity may change the bot; otherwise the exact Azure CLI command
 * says how. Whether the Teams app is in the organisation's catalog is read from Microsoft Graph only when the identity
 * already has a permission for it. Nothing here is a secret: a secret is only ever reported as present or missing, and where from.
 */

export const BOT_SCOPE = "https://api.botframework.com/.default";
const ARM = "https://management.azure.com";
const ARM_SCOPE = "https://management.azure.com/.default";
const GRAPH = "https://graph.microsoft.com/v1.0";
const GRAPH_SCOPE = "https://graph.microsoft.com/.default";
const BOT_API = "2022-09-15";
const PERMISSIONS_API = "2022-04-01";
const GRAPH_API = "2022-10-01";
const CATALOG_ROLES = ["AppCatalog.Read.All", "AppCatalog.ReadWrite.All"];
// What Azure Resource Manager fills in itself: never sent back when the endpoint is changed.
const READ_ONLY = new Set(["endpointVersion", "configuredChannels", "enabledChannels", "cmekEncryptionStatus", "isDeveloperAppInsightsApiKeySet", "migrationToken", "privateEndpointConnections", "provisioningState"]);
const BOT_TYPE = { "managed-identity": "UserAssignedMSI", "app-registration": "SingleTenant" };
const TYPE_LABEL = { UserAssignedMSI: "User-assigned managed identity", SingleTenant: "Single tenant", MultiTenant: "Multi-tenant" };
const RESOURCE = /^\/subscriptions\/([^/]+)\/resourceGroups\/([^/]+)\/providers\/Microsoft\.BotService\/botServices\/([^/]+)$/i;

const lower = (value) => String(value ?? "").trim().toLowerCase();
const clip = (value, max = 200) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const bad = (message, status = 400, extra = {}) => Object.assign(new Error(message), { status, ...extra });
const escape = (text) => text.replace(/[.+?^${}()|[\]\\]/g, "\\$&");

/** How the checks reach Azure (the app's own identity) and how the bot signs in: a test replaces them. */
export const probe = {
  token: (scope) => getToken(scope),
  fetch: (url, init) => fetch(url, init),
  credential: (kind, { clientId, tenantId, secret }) => (kind === "secret" ? new ClientSecretCredential(tenantId, clientId, secret) : new ManagedIdentityCredential({ clientId })),
};

const appClientId = () => lower(process.env.AZURE_CLIENT_ID);
// Set in the app (Key Vault) or the deployment's, read when it is used: a replaced secret applies at once.
const botSecret = () => secretValue("TEAMS_BOT_SECRET").trim();
const SECRET_FROM = { app: "Its secret is set in the app, kept in Key Vault (TEAMS_BOT_SECRET)", deployment: "Its secret is the deployment's (TEAMS_BOT_SECRET)" };

/** The address Teams has to send the bot's messages to: where this app is reached from outside the network. */
export const expectedEndpoint = () => (config.callbackHost ? `https://${config.callbackHost}/api/teams/messages` : null);

/**
 * How the bot signs in now: "app" (the app's own managed identity, as the hosted app always did), "identity" (another
 * user-assigned managed identity on the container app, whose client ID is the bot's app ID) or "secret" (a single-tenant
 * app registration, with TEAMS_BOT_SECRET).
 */
export function botSignIn() {
  const { auth, botId, tenantId } = config.teams;
  if (auth === "app-registration") return { kind: "secret", clientId: botId, tenantId, secret: Boolean(botSecret()), label: "A single-tenant app registration", detail: botSecret() ? (SECRET_FROM[secretSource("TEAMS_BOT_SECRET")] ?? SECRET_FROM.deployment) : "Its secret (TEAMS_BOT_SECRET) is not set: set it here, kept in Key Vault, or in the deployment" };
  const own = appClientId();
  if (!own || botId === own) return { kind: "app", clientId: botId, label: "The app's managed identity", detail: "No password or secret" };
  return { kind: "identity", clientId: botId, label: "A managed identity of the app", detail: `Another user-assigned identity on the container app (client ID ${botId}); the app's own is ${own}` };
}

const credentials = new Map();
const tokens = new Map();

/** The bot's own token for the Bot Connector, as `botSignIn` says it signs in. */
export async function botToken() {
  const how = botSignIn();
  if (how.kind === "app") return probe.token(BOT_SCOPE);
  if (how.kind === "secret" && !botSecret()) throw bad("TEAMS_BOT_SECRET is not in the deployment or set in the app (Admin › Microsoft Teams), so the app registration cannot sign in", 503);
  // A replaced secret is another credential (its digest only, never the secret, is in the key).
  const key = `${how.kind}|${how.tenantId ?? ""}|${how.clientId}${how.kind === "secret" ? `|${createHash("sha256").update(botSecret()).digest("hex").slice(0, 16)}` : ""}`;
  const hit = tokens.get(key);
  if (hit && hit.expiresOnTimestamp - Date.now() > 5 * 60_000) return hit.token;
  if (!credentials.has(key)) credentials.set(key, probe.credential(how.kind, { clientId: how.clientId, tenantId: how.tenantId, secret: botSecret() }));
  const token = await credentials.get(key).getToken(BOT_SCOPE);
  if (!token?.token) throw new Error("No token came back");
  tokens.set(key, token);
  return token.token;
}

/** A token's claims (the app reads its own tokens: which app and organisation they are for, which permissions they carry). */
export function claimsOf(token) {
  try {
    return JSON.parse(Buffer.from(String(token).split(".")[1], "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

/** The Azure Bot resource's subscription, resource group and name. */
export function botParts(resourceId) {
  const m = RESOURCE.exec(resourceId ?? "");
  return m ? { subscription: m[1], group: m[2], name: m[3] } : null;
}

/** The Azure CLI command that points the Azure Bot at this app (for an administrator to run). */
export function endpointCommand(resourceId, endpoint = expectedEndpoint()) {
  const p = botParts(resourceId);
  const where = p ? `--subscription ${p.subscription} --resource-group ${p.group} --name ${p.name}` : "--resource-group <resource group> --name <bot name>";
  return `az bot update ${where} --endpoint "${endpoint ?? "https://<the app's address>/api/teams/messages"}"`;
}

async function arm(pathname, { method = "GET", body = null, api = BOT_API } = {}) {
  const token = await probe.token(ARM_SCOPE);
  const response = await probe.fetch(`${ARM}${pathname}${pathname.includes("?") ? "&" : "?"}api-version=${api}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: response.status, ok: response.ok, json, error: response.ok ? null : clip(json?.error?.message ?? text, 240) };
}

/** Whether the app's identity may change the bot (Microsoft.BotService/botServices/write on it): true, false, or null when it cannot tell. */
async function mayChange(resourceId) {
  const r = await arm(`${resourceId}/providers/Microsoft.Authorization/permissions`, { api: PERMISSIONS_API }).catch(() => null);
  if (!r?.ok) return null;
  const action = "microsoft.botservice/botservices/write";
  const covers = (pattern) => new RegExp(`^${String(pattern).toLowerCase().split("*").map(escape).join(".*")}$`).test(action);
  return (r.json?.value ?? []).some((p) => (p.actions ?? []).some(covers) && !(p.notActions ?? []).some(covers));
}

/** Azure Bots whose app ID is the bot's, as far as the app's identity can see (Azure Resource Graph). */
async function findBots(botId) {
  if (!GUID.test(botId)) return [];
  const token = await probe.token(ARM_SCOPE);
  const query = `resources | where type =~ 'microsoft.botservice/botservices' | where tolower(tostring(properties.msaAppId)) == '${lower(botId)}' | project id, name, resourceGroup, subscriptionId`;
  const response = await probe.fetch(`${ARM}/providers/Microsoft.ResourceGraph/resources?api-version=${GRAPH_API}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ query }), signal: AbortSignal.timeout(20_000) });
  if (!response.ok) return [];
  const body = await response.json().catch(() => ({}));
  return (Array.isArray(body.data) ? body.data : []).map((b) => ({ id: b.id, name: b.name, resourceGroup: b.resourceGroup, subscriptionId: b.subscriptionId })).slice(0, 5);
}

let last = null;
/** The last check (the Admin page shows it until the next one). */
export const lastCheck = () => last;

/**
 * Check the bot: its settings, a token from the Bot Framework with its own identity, and the Azure Bot resource read with
 * the app's identity (endpoint, app ID, type, tenant, the Microsoft Teams channel). Each step is { key, label, ok (true,
 * false, or null: not checked), detail }; `fix` says how the endpoint is put right when it is wrong.
 */
export async function checkBot() {
  const t = config.teams;
  const steps = [];
  const step = (key, label, ok, detail) => steps.push({ key, label, ok, detail: clip(detail, 400) });
  const endpoint = expectedEndpoint();
  const how = botSignIn();
  const result = { at: new Date().toISOString(), test: t.test, steps, bot: null, fix: null, found: [] };
  const done = () => {
    result.ok = steps.every((s) => s.ok !== false);
    last = result;
    return result;
  };

  if (!t.botId) {
    step("app", "Bot app ID", false, "Not set, so Microsoft Teams is off: enter the Azure Bot's app ID in “The bot” below");
    return done();
  }
  step("app", "Bot app ID", GUID.test(t.botId), GUID.test(t.botId) ? t.botId : `${t.botId} is not an app ID (a GUID)`);
  step("signin", "Signs in as", how.kind === "secret" ? how.secret : true, `${how.label}: ${how.detail[0].toLowerCase()}${how.detail.slice(1)}`);

  if (t.test) step("token", "Token from the Bot Framework", null, "Test mode: the app talks to a local stand-in and asks for no token");
  else if (how.kind === "app" && !config.hosted) step("token", "Token from the Bot Framework", null, "Not checked without the app's public address (PUBLIC_HOSTNAME): the bot signs in as the app's managed identity");
  else {
    try {
      const claims = claimsOf(await botToken());
      const app = lower(claims?.appid ?? claims?.azp);
      const tenant = lower(claims?.tid);
      const ok = !app || app === t.botId;
      step("token", "Token from the Bot Framework", ok, ok ? `Signed in as ${app || t.botId}${tenant ? ` (tenant ${tenant})` : ""}: the bot can send to Teams` : `The token is for ${app}, not the bot's app ID ${t.botId}: choose how the bot signs in to match the Azure Bot`);
    } catch (error) {
      step("token", "Token from the Bot Framework", false, `No token: ${clip(error.message, 240)}`);
    }
  }
  step("endpoint", "This app's messaging endpoint", endpoint ? true : null, endpoint ?? "This server has no public address (PUBLIC_HOSTNAME): Teams cannot reach it");

  if (!t.resourceId) {
    try {
      result.found = await findBots(t.botId);
    } catch {
      result.found = [];
    }
    step("resource", "Azure Bot resource", null, result.found.length ? `Not set here. Found ${result.found.map((b) => b.name).join(", ")} with this app ID: use it to check its endpoint and channel` : "Not set: enter the Azure Bot's resource ID in “The bot” below to check its endpoint and Teams channel");
    return done();
  }
  let bot;
  try {
    bot = await arm(t.resourceId);
  } catch (error) {
    step("resource", "Azure Bot resource", false, `Azure Resource Manager could not be reached: ${clip(error.message)}`);
    return done();
  }
  if (bot.status === 401 || bot.status === 403) {
    step("resource", "Azure Bot resource", false, `The app's identity may not read the bot (HTTP ${bot.status}): give it Reader on ${t.resourceId}`);
    return done();
  }
  if (!bot.ok) {
    step("resource", "Azure Bot resource", false, bot.status === 404 ? `No Azure Bot at ${t.resourceId}` : `Azure answered HTTP ${bot.status}${bot.error ? `: ${bot.error}` : ""}`);
    return done();
  }
  const p = bot.json?.properties ?? {};
  result.bot = { resourceId: t.resourceId, name: bot.json?.name ?? null, sku: bot.json?.sku?.name ?? null, endpoint: p.endpoint ?? null, appId: lower(p.msaAppId) || null, type: p.msaAppType ?? null, tenantId: lower(p.msaAppTenantId) || null, identity: p.msaAppMSIResourceId ?? null, channels: p.enabledChannels ?? [] };
  step("resource", "Azure Bot resource", true, `${result.bot.name}${result.bot.sku ? ` · ${result.bot.sku}` : ""}`);
  const sameEndpoint = Boolean(endpoint) && lower(p.endpoint).replace(/\/+$/, "") === endpoint;
  step("botEndpoint", "Messaging endpoint on the Azure Bot", endpoint ? sameEndpoint : null, !p.endpoint ? "None set" : sameEndpoint ? p.endpoint : `${p.endpoint}${endpoint ? `: Teams messages go there, not to this app (${endpoint})` : ""}`);
  step("botApp", "App ID on the Azure Bot", lower(p.msaAppId) === t.botId, lower(p.msaAppId) === t.botId ? p.msaAppId : `${p.msaAppId ?? "None"}: not the bot app ID set here (${t.botId})`);
  const wanted = BOT_TYPE[t.auth] ?? "UserAssignedMSI";
  step("botType", "Type", p.msaAppType === wanted, p.msaAppType === wanted ? TYPE_LABEL[p.msaAppType] : `${TYPE_LABEL[p.msaAppType] ?? p.msaAppType ?? "Unknown"}: the bot here signs in as ${how.label.toLowerCase()} (${TYPE_LABEL[wanted]})`);
  if (t.tenantId) step("botTenant", "Tenant on the Azure Bot", !p.msaAppTenantId || lower(p.msaAppTenantId) === t.tenantId, p.msaAppTenantId ? (lower(p.msaAppTenantId) === t.tenantId ? p.msaAppTenantId : `${p.msaAppTenantId}: not the tenant set here (${t.tenantId})`) : "None (multi-tenant)");
  const channel = await arm(`${t.resourceId}/channels/MsTeamsChannel`).catch(() => null);
  const teamsOn = channel?.ok ? channel.json?.properties?.properties?.isEnabled !== false : false;
  const parts = botParts(t.resourceId);
  step(
    "teams",
    "Microsoft Teams channel",
    channel?.ok || channel?.status === 404 ? teamsOn : null,
    channel?.ok ? (teamsOn ? "On" : "Added but switched off: switch it on in Azure Bot › Channels › Microsoft Teams") : channel?.status === 404 ? `Not added: Azure Bot › Channels › Microsoft Teams, or az bot msteams create --subscription ${parts?.subscription} --resource-group ${parts?.group} --name ${parts?.name}` : `Could not be read${channel ? ` (HTTP ${channel.status})` : ""}`,
  );
  if (endpoint && !sameEndpoint) {
    const can = await mayChange(t.resourceId);
    result.fix = { endpoint, current: p.endpoint ?? null, can, command: endpointCommand(t.resourceId, endpoint), grant: `az role assignment create --assignee ${appClientId() || "<the app's client ID>"} --role Contributor --scope ${t.resourceId}` };
  }
  return done();
}

/**
 * Points the Azure Bot's messaging endpoint at this app, with the app's own identity (it needs Contributor on the bot):
 * the bot as Azure has it, with the new endpoint (Azure Resource Manager PATCH). { changed, endpoint, was }.
 */
export async function fixEndpoint() {
  const endpoint = expectedEndpoint();
  const resourceId = config.teams.resourceId;
  if (!endpoint) throw bad("This server has no public address (PUBLIC_HOSTNAME) to point the bot at", 409);
  if (!resourceId) throw bad("Enter the Azure Bot's resource ID in “The bot” first", 409);
  const current = await arm(resourceId);
  if (current.status === 401 || current.status === 403) throw bad(`The app's identity may not read the bot: give it Contributor on it, or run ${endpointCommand(resourceId, endpoint)}`, 409, { command: endpointCommand(resourceId, endpoint) });
  if (!current.ok) throw bad(`Azure answered HTTP ${current.status}${current.error ? `: ${current.error}` : ""}`, 502);
  const properties = current.json?.properties ?? {};
  const was = properties.endpoint ?? null;
  if (lower(was).replace(/\/+$/, "") === endpoint) return { changed: false, endpoint, was };
  const writable = Object.fromEntries(Object.entries(properties).filter(([key, value]) => value != null && !READ_ONLY.has(key)));
  const r = await arm(resourceId, { method: "PATCH", body: { properties: { ...writable, endpoint } } });
  if (r.status === 401 || r.status === 403) throw bad(`The app's identity may not change the bot. Give it Contributor on the bot, or run: ${endpointCommand(resourceId, endpoint)}`, 409, { command: endpointCommand(resourceId, endpoint) });
  if (!r.ok) throw bad(`Azure answered HTTP ${r.status}${r.error ? `: ${r.error}` : ""}`, 502);
  if (last?.fix) last = { ...last, fix: null, steps: last.steps.map((s) => (s.key === "botEndpoint" ? { ...s, ok: true, detail: endpoint } : s)) };
  return { changed: true, endpoint, was };
}

/**
 * Whether the Teams app (its manifest ID) is in the organisation's app catalog: read from Microsoft Graph only when the
 * app's identity already has a permission for it (AppCatalog.Read.All); otherwise how to check. { state, detail, how }.
 */
export async function catalogCheck({ appId, name, version }) {
  const how = [`In the Teams admin center, open Teams apps › Manage apps and search for “${name}” (its app ID is ${appId}).`, "Or give the app's identity the Microsoft Graph application permission AppCatalog.Read.All (an administrator consents to it), then check again here: a new permission can take up to a day to reach the identity's token."];
  let token;
  try {
    token = await probe.token(GRAPH_SCOPE);
  } catch (error) {
    return { state: "unknown", detail: `The app's identity could not sign in to Microsoft Graph: ${clip(error.message)}`, how };
  }
  const roles = claimsOf(token)?.roles ?? [];
  if (!roles.some((r) => CATALOG_ROLES.includes(r))) return { state: "not-permitted", detail: "The app's identity has no Microsoft Graph permission to read the Teams app catalog, so it does not look.", how };
  const filter = encodeURIComponent(`externalId eq '${appId}'`);
  let response;
  try {
    response = await probe.fetch(`${GRAPH}/appCatalogs/teamsApps?$filter=${filter}&$expand=appDefinitions`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
  } catch (error) {
    return { state: "unknown", detail: `Microsoft Graph could not be reached: ${clip(error.message)}`, how };
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) return { state: "unknown", detail: `Microsoft Graph answered HTTP ${response.status}${body?.error?.message ? `: ${clip(body.error.message)}` : ""}`, how };
  const app = (body.value ?? []).find((a) => a.distributionMethod === "organization") ?? body.value?.[0] ?? null;
  if (!app) return { state: "missing", detail: `Not in the organisation's app catalog yet: upload the package (version ${version}) in the Teams admin center.`, how: [] };
  const definition = (app.appDefinitions ?? []).at(-1) ?? null;
  const current = definition?.version === version;
  return { state: current ? "current" : "older", detail: `${definition?.displayName ?? app.displayName ?? name} ${definition?.version ?? ""} is in the organisation's app catalog${definition?.publishingState ? ` (${definition.publishingState})` : ""}${current ? "" : `: upload version ${version} to update it`}.`, how: [], version: definition?.version ?? null };
}

// ---- the app icon as the AI workforce's crest ----

const hex = (value, fallback) => (/^#[0-9a-f]{6}$/i.test(value ?? "") ? value : fallback);

/** A white outline on a transparent background (Teams' 32 × 32 icon): the crest's ring with the AI spark inside. */
function outline(size = 32) {
  const rgba = Buffer.alloc(size * size * 4);
  const n = 4;
  const inside = (x, y) => {
    const d = Math.hypot(x - 50, y - 50);
    return (d <= 49 && d >= 41.5) || Math.sqrt(Math.abs(x - 50) / 24) + Math.sqrt(Math.abs(y - 50) / 24) <= 1;
  };
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let hits = 0;
      for (let sy = 0; sy < n; sy++) for (let sx = 0; sx < n; sx++) if (inside(((px + (sx + 0.5) / n) / size) * 100, ((py + (sy + 0.5) / n) / size) * 100)) hits++;
      rgba.set([255, 255, 255, Math.round((hits / (n * n)) * 255)], (py * size + px) * 4);
    }
  }
  return encodePng(size, size, rgba);
}

/** The Teams app's icons as the AI workforce's crest: `name` (the product's) in the theme's colours. */
export function crestIcons(name, { accent, highlight } = {}) {
  return { color: crestPng(String(name || "AI Workforce"), { accent: hex(accent, "#0c192d"), gold: hex(highlight, "#a8864a") }), outline: outline() };
}
