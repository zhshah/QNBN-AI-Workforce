import sql from "mssql";
import { access, addRules, readOnly } from "../access.js";
import { COGNITIVE_SCOPE, credential, getToken } from "../azure.js";
import { config } from "../config.js";
import { isDemoTenant } from "../demo-tenant.js";
import { platform, signInState, useRoleLookup } from "../platform-config.js";
import { appRestart } from "../platform-restart.js";
import { secretSource } from "../secrets.js";
import { settings } from "../settings.js";

/**
 * Admin's platform settings (server/platform-config.js's groups): how the AI services, the data stores and the sign-in
 * stand, a check of each one with the app's own identity (with what the form holds, before it is saved), what stays in
 * the deployment by design, and the restart that applies the settings the app builds on as it starts. Global
 * Administrators only; every check and restart is audited.
 */

addRules({
  changing: [
    ["POST", /^\/api\/admin\/platform-config\/check$/, "*", "Platform settings: check an AI service, the database, Azure Maps or the sign-in with the app's identity (Global Administrator only)"],
    ["POST DELETE", /^\/api\/admin\/platform-config\/restart$/, "*", "Platform settings: restart the app to apply the saved settings, or call it off (Global Administrator only)"],
  ],
  reads: [[/^\/api\/admin\/platform-config$/, "*", "Platform settings: how the AI services, data stores and sign-in stand (Global Administrator only)"]],
});

const SEARCH_SCOPE = "https://search.azure.com/.default";
const MAPS_SCOPE = "https://atlas.microsoft.com/.default";
const SEARCH_API = "2024-07-01";
// The data-plane API that still lists an Azure OpenAI resource's deployments (only to name them when one is not found).
const DEPLOYMENTS_API = "2022-12-01";
const LOGIN = "https://login.microsoftonline.com";
const TIMEOUT_MS = 20_000;
// Checks are few: twenty in ten minutes, whoever runs them.
const CHECKS = { max: 20, windowMs: 10 * 60_000 };
const NAMES = { "platform.chat": "the text model", "platform.embeddings": "the embeddings model", "platform.search": "Azure AI Search", "platform.docintel": "Document Intelligence", "platform.sql": "the Designer database", "platform.maps": "Azure Maps", "platform.signin": "the Microsoft Entra ID sign-in" };
const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const trimSlash = (url) => String(url ?? "").replace(/\/+$/, "");
const clip = (text, max = 200) => String(text ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max);
const host = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return String(url ?? "") || null;
  }
};
const plural = (n, one, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** What the checks call (the tests replace them): tokens with the app's identity, HTTPS, and Azure SQL. */
export const probe = {
  token: (scope) => getToken(scope),
  fetch: (url, init) => fetch(url, init),
  sql: (target) => querySql(target),
};

/** The identity every check uses: the app's own. */
function identity() {
  return { kind: config.hosted ? "managed identity" : "the Azure sign-in on this computer", clientId: process.env.AZURE_CLIENT_ID?.trim() || null, tenantId: config.tenantId ?? null };
}
const appName = () => (identity().clientId ? `the app's identity (app ID ${identity().clientId})` : "the app's identity");

/** One call with the app's identity (no token for public endpoints): { ok, status, body, ms }. */
async function call(url, { scope = COGNITIVE_SCOPE, method = "GET", body = null, headers = {} } = {}) {
  const auth = scope ? { Authorization: `Bearer ${await probe.token(scope)}` } : {};
  const started = Date.now();
  const response = await probe.fetch(url, { method, headers: { ...auth, ...(body ? { "Content-Type": "application/json" } : {}), Accept: "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(TIMEOUT_MS) });
  const text = await response.text().catch(() => "");
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { ok: response.ok, status: response.status, body: json, text, ms: Date.now() - started };
}

/** What went wrong before a service answered: the token, the address or the network. */
function unreachable(label, where, error) {
  const text = `${error?.code ?? ""} ${error?.cause?.code ?? ""} ${error?.name ?? ""} ${error?.message ?? error}`;
  if (/AADSTS|CredentialUnavailable|ManagedIdentity|az login|authentication failed|getToken/i.test(text)) return { label, ok: false, detail: `The app could not get a token with its identity: ${clip(error?.message)}`, advice: config.hosted ? "Check the container app's managed identity (AZURE_CLIENT_ID)." : "Sign in with az login on this computer." };
  if (/ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(text)) return { label, ok: false, detail: `Nothing answers at ${where}`, advice: "Check the address, and that the app's network reaches it (DNS, private endpoint)." };
  if (/timeout|aborted/i.test(text)) return { label, ok: false, detail: `${where} did not answer in ${TIMEOUT_MS / 1000} seconds`, advice: "Check that the app's network reaches it (firewall, private endpoint)." };
  return { label, ok: false, detail: `${where} could not be reached: ${clip(error?.message)}` };
}

/** A service's refusal, with what to do about it. */
function refused(label, where, r, role) {
  const said = clip(r.body?.error?.message ?? r.body?.message ?? r.text, 220);
  if (r.status === 401 || r.status === 403) {
    const network = /public (network )?access|private endpoint|virtual network|firewall|IP address/i.test(said);
    return { label, ok: false, detail: `${where} refused ${appName()} (HTTP ${r.status})${said ? `: ${said}` : ""}`, advice: network ? "Let the app's network reach it (its networking settings, or a private endpoint)." : `Give ${appName()} ${role} on it (Access control (IAM)), then check again: a new role can take a few minutes.` };
  }
  return { label, ok: false, detail: `${where} answered HTTP ${r.status}${said ? `: ${said}` : ""}` };
}

/** An Azure OpenAI resource's deployments, to name them when the one asked for is not there (null when it won't say). */
async function deploymentsOf(endpoint) {
  try {
    const r = await call(`${endpoint}/openai/deployments?api-version=${DEPLOYMENTS_API}`);
    const list = (r.ok ? (r.body?.data ?? []) : []).map((d) => `${d.id}${d.model ? ` (${d.model})` : ""}`).filter(Boolean);
    return list.length ? list.slice(0, 12).join(", ") : null;
  } catch {
    return null;
  }
}

async function checkChat(v) {
  const label = "Text model";
  if (!v.deployment) return [{ label, ok: false, detail: "No deployment name: the AI features say that no model is configured", advice: "Enter the chat model's deployment name." }];
  const base = trimSlash(v.endpoint);
  const where = host(base);
  let r;
  try {
    r = await call(`${base}/openai/v1/chat/completions`, { method: "POST", body: { model: v.deployment, messages: [{ role: "user", content: "Reply with the word OK." }], max_completion_tokens: 64 } });
  } catch (error) {
    return [unreachable(label, where, error)];
  }
  if (r.ok) return [{ label, ok: true, detail: `${v.deployment} on ${where} answered ${appName()} in ${r.ms} ms${r.body?.model ? ` (model ${clip(r.body.model, 60)})` : ""}` }];
  if (r.status === 429) return [{ label, ok: null, detail: `${v.deployment} on ${where} is there, but busy right now (its tokens per minute)`, advice: "Raise the deployment's rate limit in the Foundry portal if the agents often wait." }];
  if (r.status === 404) {
    const list = await deploymentsOf(base);
    return [{ label, ok: false, detail: `${where} has no deployment named ${v.deployment}${list ? `: it has ${list}` : ""}`, advice: "Enter the name of a chat model's deployment on this resource (Foundry portal › Deployments)." }];
  }
  return [refused(label, where, r, "Cognitive Services OpenAI User")];
}

/** The vectors' dimensions of the search index the app runs with (null when the service won't say). */
async function indexDimensions() {
  try {
    const r = await call(`${trimSlash(config.search.endpoint)}/indexes/${encodeURIComponent(config.search.index)}?api-version=${SEARCH_API}`, { scope: SEARCH_SCOPE });
    return r.ok ? (r.body?.fields?.find((f) => f.name === "contentVector")?.dimensions ?? null) : null;
  } catch {
    return null;
  }
}

async function checkEmbeddings(v) {
  const label = "Embeddings model";
  const base = trimSlash(v.endpoint);
  const where = host(base);
  let r;
  try {
    r = await call(`${base}/openai/v1/embeddings`, { method: "POST", body: { model: v.deployment, input: ["How the knowledge search reads a question"] } });
  } catch (error) {
    return [unreachable(label, where, error)];
  }
  if (r.status === 404) {
    const list = await deploymentsOf(base);
    return [{ label, ok: false, detail: `${where} has no deployment named ${v.deployment}${list ? `: it has ${list}` : ""}`, advice: "Enter the name of an embeddings model's deployment on this resource." }];
  }
  if (!r.ok) return [r.status === 429 ? { label, ok: null, detail: `${v.deployment} on ${where} is there, but busy right now (its tokens per minute)` } : refused(label, where, r, "Cognitive Services OpenAI User")];
  const dimensions = r.body?.data?.[0]?.embedding?.length ?? 0;
  const stored = (await indexDimensions()) ?? config.embeddings.dimensions;
  const checks = [
    dimensions === stored
      ? { label, ok: true, detail: `${v.deployment} on ${where} answered ${appName()} in ${r.ms} ms: ${dimensions} dimensions, as the search index stores` }
      : { label, ok: false, detail: `${v.deployment} returns ${dimensions} dimensions: the search index stores ${stored}`, advice: `Choose a model that returns ${stored} dimensions, e.g. text-embedding-3-small.` },
  ];
  const running = config.embeddings;
  if (checks[0].ok && (trimSlash(running.endpoint) !== base || running.deployment !== v.deployment)) checks.push({ label: "Search index", ok: null, detail: "Another model than the one the index was built with: once saved, the app builds the index again when it restarts (the knowledge search is partial for a few minutes)" });
  return checks;
}

async function checkSearch(v) {
  const label = "Azure AI Search";
  const base = trimSlash(v.endpoint);
  const where = host(base);
  const index = encodeURIComponent(v.index);
  try {
    const def = await call(`${base}/indexes/${index}?api-version=${SEARCH_API}`, { scope: SEARCH_SCOPE });
    if (def.status === 404) {
      const list = await call(`${base}/indexes?api-version=${SEARCH_API}&$select=name`, { scope: SEARCH_SCOPE });
      if (!list.ok) return [refused(label, where, list, "Search Service Contributor and Search Index Data Contributor")];
      const names = (list.body?.value ?? []).map((i) => i.name).filter(Boolean);
      return [{ label, ok: null, detail: `${where} answered ${appName()}; it has no index named ${v.index} yet${names.length ? ` (it has ${names.slice(0, 8).join(", ")})` : ""}`, advice: "Once saved, the app creates and fills it when it restarts: its identity needs Search Service Contributor and Search Index Data Contributor on the service." }];
    }
    if (!def.ok) return [refused(label, where, def, "Search Service Contributor and Search Index Data Contributor")];
    const stats = await call(`${base}/indexes/${index}/stats?api-version=${SEARCH_API}`, { scope: SEARCH_SCOPE });
    const count = stats.ok ? stats.body?.documentCount : null;
    const fields = def.body?.fields ?? [];
    const dimensions = fields.find((f) => f.name === "contentVector")?.dimensions ?? null;
    const checks = [{ label, ok: true, detail: `${v.index} on ${where} answered ${appName()}: ${Number.isFinite(count) ? plural(count, "document") : "its document count is not readable"}${dimensions ? `, vectors of ${dimensions} dimensions` : ""}` }];
    if (!["docType", "content", "contentVector"].every((name) => fields.some((f) => f.name === name))) checks.push({ label: "Index fields", ok: false, detail: `${v.index} is not one this app made (it lacks its fields)`, advice: "Enter a new index name: the app creates it when it restarts." });
    else if (dimensions && dimensions !== config.embeddings.dimensions) checks.push({ label: "Index fields", ok: false, detail: `Its vectors have ${dimensions} dimensions; the app's have ${config.embeddings.dimensions}`, advice: "Enter a new index name: the app creates it when it restarts." });
    return checks;
  } catch (error) {
    return [unreachable(label, where, error)];
  }
}

async function checkDocIntel(v) {
  const label = "Document Intelligence";
  const base = trimSlash(v.endpoint);
  if (!base) return [{ label, ok: null, detail: "No endpoint: passports and files are not read" }];
  const where = host(base);
  const checks = [];
  for (const [model, use] of [["prebuilt-idDocument", "passports"], ["prebuilt-layout", "PDF and Office files"]]) {
    try {
      const r = await call(`${base}/documentintelligence/documentModels/${model}?api-version=${encodeURIComponent(v.apiVersion)}`);
      if (r.ok) checks.push({ label: `${label}: ${use}`, ok: true, detail: `${where} answered ${appName()} in ${r.ms} ms: ${model} is there` });
      else if (r.status === 404) checks.push({ label: `${label}: ${use}`, ok: false, detail: `${where} has no ${model} with API version ${v.apiVersion}${clip(r.body?.error?.message) ? `: ${clip(r.body.error.message)}` : ""}`, advice: "Use API version 2024-11-30 or later, on a resource with Document Intelligence." });
      else checks.push(refused(`${label}: ${use}`, where, r, "Cognitive Services User"));
    } catch (error) {
      checks.push(unreachable(`${label}: ${use}`, where, error));
      break;
    }
  }
  return checks;
}

/** Signs in to the database with the app's identity and reads who it is there and what it may do. */
async function querySql({ server, database }) {
  const pool = new sql.ConnectionPool({
    server,
    database,
    port: 1433,
    options: { encrypt: true, trustServerCertificate: false },
    authentication: { type: "token-credential", options: { credential } },
    connectionTimeout: TIMEOUT_MS,
    requestTimeout: 15_000,
    pool: { max: 1, min: 0, idleTimeoutMillis: 1000 },
  });
  try {
    await pool.connect();
    const result = await pool.request().query("SELECT DB_NAME() AS db, USER_NAME() AS who, (SELECT COUNT(*) FROM sys.tables WHERE name LIKE 'Designer%' OR name = 'FacilityAssets') AS tables, IS_ROLEMEMBER('db_owner') AS owner, IS_ROLEMEMBER('db_datareader') AS reader, IS_ROLEMEMBER('db_datawriter') AS writer, IS_ROLEMEMBER('db_ddladmin') AS ddl");
    return result.recordset[0];
  } finally {
    await pool.close().catch(() => {});
  }
}

async function checkSql(v) {
  const label = "Designer database";
  if (!v.server) return [{ label, ok: null, detail: "No database: the Designer keeps its settings with the app only" }];
  const user = config.hosted ? "<the app's managed identity name>" : "<your Microsoft Entra account>";
  try {
    const row = await probe.sql({ server: v.server, database: v.database });
    const missing = row.owner ? [] : [["reader", "db_datareader"], ["writer", "db_datawriter"], ["ddl", "db_ddladmin"]].filter(([key]) => !row[key]).map(([, role]) => role);
    const tables = Number(row.tables) || 0;
    return [
      {
        label,
        ok: !missing.length,
        detail: `Signed in to ${row.db ?? v.database} on ${v.server} as ${clip(row.who, 80)}: ${tables ? `the Designer's tables are there (${tables})` : "the Designer's tables are not there yet (the app makes them as it starts)"}`,
        advice: missing.length ? `Its database user also needs ${missing.join(", ")}: ${missing.map((role) => `ALTER ROLE ${role} ADD MEMBER [${clip(row.who, 80)}];`).join(" ")}` : null,
      },
    ];
  } catch (error) {
    const text = [error.message, ...(error.originalError?.errors ?? []).map((e) => e.message), error.originalError?.message].filter(Boolean).join(" ");
    const ip = text.match(/Client with IP address '([\d.:a-f]+)' is not allowed/i)?.[1];
    if (/Login failed for user/i.test(text)) return [{ label, ok: false, detail: `${v.server} does not know ${appName()}`, advice: `In ${v.database}, as the server's Microsoft Entra admin: CREATE USER [${user}] FROM EXTERNAL PROVIDER; ALTER ROLE db_datareader ADD MEMBER [${user}]; ALTER ROLE db_datawriter ADD MEMBER [${user}]; ALTER ROLE db_ddladmin ADD MEMBER [${user}];` }];
    if (/Cannot open database/i.test(text)) return [{ label, ok: false, detail: `${v.server} has no database ${v.database}, or ${appName()} has no user in it`, advice: `Check the name; then in it: CREATE USER [${user}] FROM EXTERNAL PROVIDER (with the roles db_datareader, db_datawriter and db_ddladmin).` }];
    if (ip) return [{ label, ok: false, detail: `The server's firewall does not let the app in (IP ${ip})`, advice: "Allow Azure services and resources to access the server, or reach it through a private endpoint." }];
    if (/Deny Public Network Access/i.test(text)) return [{ label, ok: false, detail: `${v.server} takes no public connections`, advice: "Reach it through a private endpoint in the app's network." }];
    return [unreachable(label, v.server, error)];
  }
}

async function checkMaps(v) {
  const label = "Azure Maps";
  if (!v.clientId) return [{ label, ok: null, detail: "No account: no maps; the twin and Foresight use climate and distance estimates" }];
  try {
    const r = await call(`https://atlas.microsoft.com/timezone/byId/json?api-version=1.0&query=${encodeURIComponent(config.hotel.timeZone)}`, { scope: MAPS_SCOPE, headers: { "x-ms-client-id": v.clientId } });
    if (r.ok) return [{ label, ok: true, detail: `The account ${v.clientId} answered ${appName()} in ${r.ms} ms` }];
    return [refused(label, "Azure Maps", r, "Azure Maps Data Reader")];
  } catch (error) {
    return [unreachable(label, "atlas.microsoft.com", error)];
  }
}

/** Who may sign in with these values, in words: the warnings Admin shows before anything is saved. */
function signInWarnings(v) {
  const c = config.copilot;
  const state = signInState({ ...c, entraClientId: v.clientId.toLowerCase(), entraAudiences: v.audiences, entraAllowedTenants: v.allowedTenants.map((t) => t.toLowerCase()) });
  const warnings = [];
  if (!state.on) warnings.push({ label: "Sign-in", ok: null, detail: "Off: without the Entra app ID or an audience only connector keys are accepted" });
  if (v.allowedTenants.length && state.home && !state.tenants.includes(state.home)) warnings.push({ label: "The app's own organisation", ok: null, detail: `Its tenant (${state.home}) is not in the list: its own people cannot sign in`, advice: "Add it, unless only the other organisations' people should." });
  return { state, warnings };
}

async function checkSignIn(v) {
  const { state, warnings } = signInWarnings(v);
  const checks = [];
  for (const tenant of state.tenants.slice(0, 10)) {
    const label = tenant === state.home ? "The app's own organisation" : "Another organisation";
    try {
      const r = await call(`${LOGIN}/${tenant}/v2.0/.well-known/openid-configuration`, { scope: null });
      const issuer = r.body?.issuer ?? "";
      if (r.ok && issuer.toLowerCase() === `${LOGIN}/${tenant}/v2.0`) checks.push({ label, ok: true, detail: `${tenant}: Microsoft Entra ID signs its people in` });
      else checks.push({ label, ok: false, detail: `${tenant}: ${r.status === 400 || r.status === 404 ? "no organisation with this tenant ID" : `Microsoft Entra ID answered HTTP ${r.status}`}`, advice: "Check the tenant ID (Microsoft Entra admin center › Overview)." });
    } catch (error) {
      checks.push(unreachable(label, "login.microsoftonline.com", error));
      break;
    }
  }
  return [...checks, ...warnings];
}

const CHECKERS = { "platform.chat": checkChat, "platform.embeddings": checkEmbeddings, "platform.search": checkSearch, "platform.docintel": checkDocIntel, "platform.sql": checkSql, "platform.maps": checkMaps, "platform.signin": checkSignIn };

const recent = [];
function takeCheck() {
  const now = Date.now();
  while (recent.length && now - recent[0] > CHECKS.windowMs) recent.shift();
  if (recent.length >= CHECKS.max) throw bad(`${CHECKS.max} checks in ten minutes: try again in a few minutes`, 429);
  recent.push(now);
}

/** A check of a group with what the form holds (or the saved values): every service it names answers, or says what to do. */
export async function runCheck({ group, values } = {}, who = null) {
  if (!Object.hasOwn(CHECKERS, group)) throw bad("Choose what to check: the text model, the embeddings model, Azure AI Search, Document Intelligence, the Designer database, Azure Maps or the sign-in");
  // In the form a save takes (Azure's own hosts only), else refused before anything is sent: the deployment's own values stand.
  const draft = platform.draft(group, values && typeof values === "object" && !Array.isArray(values) ? values : {});
  takeCheck();
  const checks = await CHECKERS[group](draft);
  const ok = checks.some((c) => c.ok === false) ? false : checks.some((c) => c.ok === true) ? true : null;
  const title = settings.group(group).title;
  access.audit(who ?? { kind: "system", name: "Admin" }, { category: "settings", action: `Checked ${NAMES[group]}`, target: settings.group(group).area, detail: `${title} · ${ok ? "ready" : ok === false ? "not ready" : "nothing to check"}` });
  return { group, ok, checks: checks.map((c) => ({ advice: null, ...c })), identity: identity() };
}

/** What stays in the deployment by design, as it stands (a secret: whether it is there and where from, never its value). */
function deploymentSettings() {
  const env = process.env;
  const value = (name, shown = env[name]?.trim()) => ({ name, value: shown || null });
  // Set in the app (kept in Key Vault) or the deployment's: { present, source: "app" | "deployment" | "missing" }.
  const secret = (name, label, present = secretSource(name) !== "missing") => ({ name, label, present, source: secretSource(name) });
  return [
    { area: "identity", why: "Who the app is: every Azure and Microsoft 365 service knows it by this identity, and Admin itself depends on it.", items: [{ ...value("AZURE_TENANT_ID", config.tenantId), label: "The app's organisation (tenant)" }, { ...value("AZURE_CLIENT_ID"), label: "The app's identity (its managed identity's client ID)" }] },
    { area: "sign-in", why: "Who reaches the console and Admin at all: changed only with the deployment, never from inside the app.", items: [{ ...value("AUTH_SIGN_IN", config.access.signIn || "off"), label: "Sign-in in front of the console" }, { ...value("ACCESS_REQUIRE_SIGN_IN", config.access.requireSignIn ? "on" : "off"), label: "Everyone acts with their own roles" }] },
    { area: "address", why: "Where people open the console, and where the services and people outside the network call the app back (Azure Front Door's address while the console is private; otherwise the same name).", items: [{ ...value("PUBLIC_HOSTNAME", config.publicHost), label: "The console's address" }, { ...value("CALLBACK_HOSTNAME", config.callbackHost), label: "Where services call the app back" }] },
    {
      area: "secrets",
      why: "Set in the app (Admin › Data & storage › Key Vault, which wins) or as the container app's secrets: only where each one comes from shows here, never its value.",
      items: [
        secret("MESH_KEY", "Agent Mesh key"),
        secret("AGENT365_SECRETS", "Agent 365 identities' secrets", Boolean(config.agent365?.secrets)),
        secret("INFOBIP_API_KEY", "Infobip API key"),
        secret("INFOBIP_WEBHOOK_TOKEN", "Infobip webhook token"),
        secret("SMS_MC_API_KEY", "Messaging Connect API key"),
        secret("TEAMS_BOT_SECRET", "Microsoft Teams bot secret"),
      ],
    },
  ];
}

/** How each platform setting stands now, for Admin's AI services, Data & storage, Organisation and sign-in areas. */
async function status() {
  const [{ designer }, { mapsServices }, { inbox }, { CLIENT_REACH, STAFF_REACH }] = await Promise.all([import("../designer.js"), import("../maps-services.js"), import("../inbox.js"), import("../qnbn-data.js")]);
  const c = config.copilot;
  const state = signInState(c);
  const role = access.externalDefaultRole();
  const others = state.tenants.filter((t) => t !== state.home);
  const d = designer.status;
  return {
    identity: identity(),
    hosted: config.hosted,
    restart: { ...appRestart.view(), pending: platform.pendingRestart() },
    ai: {
      chat: { endpoint: host(config.chat.endpoint), deployment: config.chat.deployment || null, ready: Boolean(config.chat.endpoint && config.chat.deployment) },
      embeddings: { endpoint: host(config.embeddings.endpoint), deployment: config.embeddings.deployment, dimensions: config.embeddings.dimensions },
      search: { endpoint: host(config.search.endpoint), index: config.search.index },
      docIntel: { endpoint: config.docIntel.endpoint ? host(config.docIntel.endpoint) : null, apiVersion: config.docIntel.apiVersion },
      avatar: { character: config.voiceLive.avatarCharacter, style: config.voiceLive.avatarStyle || null },
    },
    data: {
      sql: { server: config.designer.sqlServer || null, database: config.designer.sqlDatabase || null, source: d.source, connecting: Boolean(d.connecting), error: d.error ?? null, loadedAt: d.loadedAt ?? null },
      maps: { clientId: config.maps.clientId || null, ...mapsServices.status() },
    },
    organisation: {
      timeZone: config.hotel.timeZone,
      localTime: new Date().toLocaleString("en-GB", { timeZone: config.hotel.timeZone, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
      approvalThreshold: config.finance.approvalThreshold,
      approvalMinutes: config.organisation.approvalMinutes,
      humanLoopAlerts: Boolean(config.organisation.humanLoopAlerts),
      inbox: inbox.status(),
      leadNotify: Boolean(config.leads.notify),
      ceoOffice: Boolean(config.organisation.ceoOfficeEmail),
      // The test contacts the starting records reach as the app runs now (the demo tenant's own, else only those set).
      reach: { demoTenant: isDemoTenant(), email: Boolean(CLIENT_REACH.email), phone: Boolean(CLIENT_REACH.phone), staff: Object.values(STAFF_REACH).filter(Boolean).length, staffTotal: Object.keys(STAFF_REACH).length },
    },
    signin: {
      on: state.on,
      home: state.home || null,
      tenants: state.tenants.map((t) => ({ id: t, own: t === state.home })),
      audiences: state.audiences,
      scope: c.entraScope || null,
      clients: c.entraClients,
      defaultRole: role ? { id: role.id, name: role.name } : null,
      configuredRole: c.externalDefaultRole || null,
      external: others.length,
      endpoints: config.publicHost ? { mcp: `https://${config.callbackHost}/mcp`, a2a: `https://${config.callbackHost}/a2a`, metadata: `https://${config.callbackHost}/.well-known/oauth-protected-resource` } : null,
      // The roles everyone of another organisation may be given at once: the read-only ones.
      roles: access.roles().filter(readOnly).map((r) => ({ id: r.id, name: r.name })),
    },
    deployment: deploymentSettings(),
  };
}

// The default role for other organisations is a role of Access management: a save names one that exists.
useRoleLookup((value) => {
  const key = String(value).trim().toLowerCase();
  const role = access.roles().find((r) => r.id.toLowerCase() === key || r.name.toLowerCase() === key);
  return role ? { id: role.id, name: role.name, full: role.permissions.includes("*"), readOnly: readOnly(role) } : null;
});

// The agents read the mailbox again (or stop) the moment it is switched; at startup the inbox starts itself.
platform.onChange(async ({ id, values, before }) => {
  if (id !== "platform.notifications" || values.inboxRead === before?.inboxRead) return;
  const [{ mailer }, { inbox }] = await Promise.all([import("../mailer.js"), import("../inbox.js")]);
  if (mailer.started) inbox.start();
});

export default function register(app, { adminRoute, broadcast }) {
  appRestart.onChange((view) => broadcast({ type: "platform.restart", ...view }));
  app.get("/api/admin/platform-config", (_req, res, next) => (res.set("Cache-Control", "no-store"), next()), adminRoute(() => status()));
  app.post("/api/admin/platform-config/check", adminRoute((req, who) => runCheck(req.body ?? {}, who)));
  app.post(
    "/api/admin/platform-config/restart",
    adminRoute((_req, who) => {
      const pending = platform.pendingRestart();
      if (!pending.length && !appRestart.view().requested) throw bad("Nothing waits for a restart: the app already runs with the saved settings", 409);
      const result = appRestart.request({ by: who?.name ?? null, what: pending.map((p) => p.title).join(", ") });
      if (result.restarting) access.audit(who, { category: "settings", action: result.waiting ? "Asked for a restart once the calls in progress have ended" : "Restarted the app to apply the saved settings", target: "Platform", detail: pending.map((p) => `${p.title}: ${p.changes.map((x) => `${x.label} ${x.from} → ${x.to}`).join(", ")}`).join(" · ") || "No setting waited for it" });
      return { ...result, pending };
    }),
  );
  app.delete(
    "/api/admin/platform-config/restart",
    adminRoute((_req, who) => {
      const result = appRestart.cancel();
      access.audit(who, { category: "settings", action: "Called off the restart that waited for the calls to end", target: "Platform" });
      return result;
    }),
  );
}
