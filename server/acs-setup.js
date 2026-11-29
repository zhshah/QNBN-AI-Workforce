import { createHash } from "node:crypto";
import { getToken } from "./azure.js";
import { config } from "./config.js";

/**
 * Admin › Communications sets up Azure Communication Services with the app's own identity, end to end: the resource
 * as Azure Resource Manager describes it (endpoint, immutable ID, data location, linked email domains), its phone
 * numbers and WhatsApp templates (its data plane), its email domains with their DNS records and sender addresses, and
 * the Event Grid routes that put incoming calls, texts, WhatsApp messages and delivery reports on the app's Storage
 * queues. What Azure says the identity may change, it changes on request; for the rest it writes the exact Azure CLI
 * commands (Azure Cloud Shell, Bash) for an administrator. No key is read or kept.
 */

export const API = {
  communication: "2025-09-01",
  eventGrid: "2025-02-15",
  storage: "2024-01-01",
  authorization: "2022-04-01",
  resourceGraph: "2022-10-01",
  phoneNumbers: "2025-06-01",
  messages: "2024-08-30",
};
const ARM = "https://management.azure.com";
export const SCOPES = { arm: "https://management.azure.com/.default", acs: "https://communication.azure.com/.default", storage: "https://storage.azure.com/.default" };
const STORAGE_VERSION = "2021-12-02";

/** How the app reaches Azure (the tests replace both). */
export const probe = {
  token: (scope) => getToken(scope),
  fetch: (url, init) => fetch(url, init),
};

// Built-in roles by ID (the same in every tenant).
export const ROLES = {
  queueProcessor: { id: "8a0f0c08-91a1-4084-bc3d-661d67233fed", name: "Storage Queue Data Message Processor" },
  queueSender: { id: "c6a89b2d-59bc-44d0-9896-0f6e12d7b80a", name: "Storage Queue Data Message Sender" },
  queueContributor: { id: "974c5e8b-45b9-4653-ba55-5f855dd0fb88", name: "Storage Queue Data Contributor" },
};

/** Each kind of incoming event, the Storage queue it goes to and the Event Grid subscription that puts it there. */
export const ROUTES = [
  { key: "calls", setting: "callsQueue", label: "Incoming calls", queue: "incoming-calls", ttl: 3600, events: ["Microsoft.Communication.IncomingCall"] },
  { key: "sms", setting: "smsQueue", label: "Texts received and their delivery reports", queue: "sms-events", ttl: 86400, events: ["Microsoft.Communication.SMSReceived", "Microsoft.Communication.SMSDeliveryReportReceived"] },
  { key: "whatsapp", setting: "whatsappQueue", label: "WhatsApp messages and their delivery status", queue: "whatsapp-events", ttl: 86400, events: ["Microsoft.Communication.AdvancedMessageReceived", "Microsoft.Communication.AdvancedMessageDeliveryStatusUpdated"] },
  { key: "email", setting: "emailQueue", label: "Email delivery reports", queue: "email-events", ttl: 86400, events: ["Microsoft.Communication.EmailDeliveryReportReceived"] },
];

export const DOCS = {
  numbers: "https://learn.microsoft.com/azure/communication-services/quickstarts/telephony/get-phone-number",
  countries: "https://learn.microsoft.com/azure/communication-services/concepts/numbers/sub-eligibility-number-capability",
  customDomain: "https://learn.microsoft.com/azure/communication-services/quickstarts/email/add-custom-verified-domains",
  managedDomain: "https://learn.microsoft.com/azure/communication-services/quickstarts/email/add-azure-managed-domains",
  whatsapp: "https://learn.microsoft.com/azure/communication-services/quickstarts/advanced-messaging/whatsapp/connect-whatsapp-business-account",
  events: "https://learn.microsoft.com/azure/event-grid/handler-storage-queues",
  roles: "https://learn.microsoft.com/azure/role-based-access-control/role-assignments-cli",
};

// Calling codes of the countries Communication Services sells numbers in (an SMS number texts its own country).
const DIAL = { US: "+1", CA: "+1", PR: "+1", GB: "+44", IE: "+353", FR: "+33", DE: "+49", IT: "+39", ES: "+34", NL: "+31", BE: "+32", DK: "+45", SE: "+46", NO: "+47", FI: "+358", CH: "+41", AT: "+43", PT: "+351", PL: "+48", CZ: "+420", SK: "+421", LU: "+352", EE: "+372", LV: "+371", LT: "+370", SI: "+386", HR: "+385", RO: "+40", GR: "+30", AU: "+61", NZ: "+64", JP: "+81", SG: "+65", BR: "+55", MX: "+52", IN: "+91", ZA: "+27", IL: "+972" };
export const dialCodeOf = (country, number = "") => DIAL[String(country ?? "").toUpperCase()] ?? (String(number).startsWith("+1") ? "+1" : null);

const RG = "[-\\w.()]{1,90}";
const SUB = "[0-9a-fA-F-]{36}";
const RESOURCE = new RegExp(`/subscriptions/(${SUB})/resourceGroups/(${RG})/providers/Microsoft\\.Communication/communicationServices/([A-Za-z0-9-]{1,63})`, "i");
const DOMAIN = new RegExp(`^/subscriptions/(${SUB})/resourceGroups/(${RG})/providers/Microsoft\\.Communication/emailServices/([A-Za-z0-9-]{1,63})/domains/([A-Za-z0-9.-]{1,253})$`, "i");
const SERVICE = new RegExp(`^/subscriptions/(${SUB})/resourceGroups/(${RG})/providers/Microsoft\\.Communication/emailServices/([A-Za-z0-9-]{1,63})$`, "i");
const STORAGE = new RegExp(`^/subscriptions/(${SUB})/resourceGroups/(${RG})/providers/Microsoft\\.Storage/storageAccounts/([a-z0-9]{3,24})$`, "i");
const QUEUE_URL = /^https:\/\/([a-z0-9]{3,24})\.queue\.(core\.(?:windows\.net|chinacloudapi\.cn|usgovcloudapi\.net))\/([a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){2,62})\/?$/;
const USERNAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const DOMAIN_NAME = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
const SERVICE_NAME = /^[A-Za-z0-9-]{1,63}$/;
const VERIFY = ["Domain", "SPF", "DKIM", "DKIM2", "DMARC"];
const SENDS = ["Domain", "SPF", "DKIM", "DKIM2"];

const trimSlash = (url) => String(url ?? "").replace(/\/+$/, "");
const lower = (value) => String(value ?? "").toLowerCase();
const short = (text, max = 220) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const place = (value) => lower(value).replace(/[^a-z]/g, "");
// Communication Services' data locations: an email domain reports "unitedstates" where the resource says "United States".
const LOCATIONS = Object.fromEntries(["Africa", "Asia Pacific", "Australia", "Brazil", "Canada", "Europe", "France", "Germany", "India", "Japan", "Korea", "Norway", "Switzerland", "UAE", "UK", "United States"].map((name) => [place(name), name]));
const locationName = (value) => LOCATIONS[place(value)] ?? String(value ?? "");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const bad = (message, status = 400) => Object.assign(new Error(message), { status });
/** A value quoted for Bash (the commands are for Azure Cloud Shell). */
const sh = (value) => `'${String(value).replace(/'/g, `'\\''`)}'`;
/** A value quoted for Azure Resource Graph's query language. */
const kql = (value) => `'${String(value).replace(/['\\]/g, "\\$&")}'`;
const portal = (id, blade = "overview") => `https://portal.azure.com/#@${config.tenantId ?? ""}/resource${id}/${blade}`;

/** A deterministic role assignment name: the same scope, principal and role always give the same one. */
function assignmentName(...parts) {
  const h = createHash("sha1").update(parts.map(lower).join("|")).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${(8 + (parseInt(h[16], 16) & 3)).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** The resource ID in a Communication Services resource ID or a portal link to it; null when there is none. */
export function parseResourceId(text) {
  const m = RESOURCE.exec(String(text ?? "").trim());
  if (!m) return null;
  const [subscriptionId, resourceGroup, name] = [m[1].toLowerCase(), m[2], m[3]];
  return { id: `/subscriptions/${subscriptionId}/resourceGroups/${resourceGroup}/providers/Microsoft.Communication/communicationServices/${name}`, subscriptionId, resourceGroup, name };
}

export function parseDomainId(text) {
  const m = DOMAIN.exec(String(text ?? "").trim());
  if (!m) return null;
  const service = `/subscriptions/${m[1].toLowerCase()}/resourceGroups/${m[2]}/providers/Microsoft.Communication/emailServices/${m[3]}`;
  return { id: `${service}/domains/${m[4]}`, subscriptionId: m[1].toLowerCase(), resourceGroup: m[2], service: { id: service, name: m[3], resourceGroup: m[2], subscriptionId: m[1].toLowerCase() }, name: m[4] };
}

export function parseServiceId(text) {
  const m = SERVICE.exec(String(text ?? "").trim());
  return m ? { id: `/subscriptions/${m[1].toLowerCase()}/resourceGroups/${m[2]}/providers/Microsoft.Communication/emailServices/${m[3]}`, subscriptionId: m[1].toLowerCase(), resourceGroup: m[2], name: m[3] } : null;
}

export function parseStorageId(text) {
  const m = STORAGE.exec(String(text ?? "").trim());
  return m ? { id: `/subscriptions/${m[1].toLowerCase()}/resourceGroups/${m[2]}/providers/Microsoft.Storage/storageAccounts/${m[3].toLowerCase()}`, subscriptionId: m[1].toLowerCase(), resourceGroup: m[2], name: m[3].toLowerCase() } : null;
}

/** A Storage queue URL's account and queue: { url, account, suffix, queue }, or null. */
export function parseQueueUrl(url) {
  const m = QUEUE_URL.exec(String(url ?? "").trim());
  return m ? { url: `https://${m[1]}.queue.${m[2]}/${m[3]}`, account: m[1], suffix: m[2], queue: m[3] } : null;
}

// ---------- requests ----------

/** An Azure request failed: its HTTP status (0: no answer) and Azure's error code. */
function failure(httpStatus, code, message) {
  return Object.assign(new Error(short(message) || `HTTP ${httpStatus}`), { httpStatus, code: code ?? null, denied: httpStatus === 401 || httpStatus === 403 || /^Authoriz/i.test(code ?? ""), missing: httpStatus === 404 });
}

async function call(url, { method = "GET", body, scope = SCOPES.arm, headers = {}, timeoutMs = 20_000 } = {}) {
  let token;
  try {
    token = await probe.token(scope);
  } catch (error) {
    throw failure(0, "NoIdentity", `The app could not sign in to Azure with its identity: ${short(error.message, 160)}`);
  }
  let response;
  try {
    response = await probe.fetch(url, { method, headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    throw failure(0, "Unreachable", `${new URL(url).host} could not be reached: ${short(error.message, 160)}`);
  }
  const text = await response.text().catch(() => "");
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!response.ok) throw failure(response.status, data?.error?.code ?? response.headers?.get?.("x-ms-error-code") ?? null, data?.error?.message ?? (text.startsWith("<") ? "" : text));
  return { status: response.status, data, headers: response.headers };
}

const arm = (path, options) => call(`${ARM}${path}`, options);

/** What a failed request means for an administrator: who may not do what, or what is missing. */
export function explain(error, what) {
  if (error?.code === "NoIdentity" || error?.code === "Unreachable") return error.message;
  if (error?.denied) return `The app's identity may not ${what} (${error.code ?? `HTTP ${error.httpStatus}`})`;
  if (error?.missing) return `Not found: ${what.replace(/^(read|use|list) /, "")}`;
  return `Azure refused to ${what}: ${error?.message ?? "unknown error"}`;
}

async function graph(query, top = 200) {
  const { data } = await arm(`/providers/Microsoft.ResourceGraph/resources?api-version=${API.resourceGraph}`, { method: "POST", body: { query, options: { resultFormat: "objectArray", $top: top } } });
  return data?.data ?? [];
}

/** The next page of a data-plane list: only on the resource's own host (the identity's token goes with it). */
function nextUrl(link, base) {
  if (!link) return null;
  try {
    const next = new URL(link, base);
    return next.protocol === "https:" && next.host === new URL(base).host ? next.href : null;
  } catch {
    return null;
  }
}

// ---------- the app's identity and what it may do ----------

/** The identity the app reaches Azure with: its client (app) ID and its principal (object) ID, read from its own token. */
export async function identity() {
  const base = { kind: config.hosted ? "managed identity" : "the Azure sign-in on this computer", clientId: process.env.AZURE_CLIENT_ID?.trim() || null, principalId: null, tenantId: config.tenantId ?? null, principalType: config.hosted ? "ServicePrincipal" : "User", error: null };
  let token;
  try {
    token = await probe.token(SCOPES.arm);
  } catch (error) {
    return { ...base, error: `The app could not sign in to Azure: ${short(error.message, 160)}` };
  }
  try {
    const claims = JSON.parse(Buffer.from(String(token).split(".")[1] ?? "", "base64url").toString("utf8"));
    const user = claims.idtyp === "user" || Boolean(claims.upn || claims.unique_name || claims.scp);
    return { ...base, clientId: claims.appid ?? claims.azp ?? base.clientId, principalId: claims.oid ?? null, tenantId: claims.tid ?? base.tenantId, principalType: user ? "User" : "ServicePrincipal" };
  } catch {
    return base;
  }
}

const PERMISSIONS_MS = 60_000;
const permissionCache = new Map();
const wildcard = (pattern) => new RegExp(`^${String(pattern).split("*").map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`, "i");

/** Whether a list of Azure permission sets (Microsoft.Authorization/permissions) allows an action. */
export function allows(sets, action) {
  return (sets ?? []).some((p) => (p.actions ?? []).some((a) => wildcard(a).test(action)) && !(p.notActions ?? []).some((a) => wildcard(a).test(action)));
}

/** Whether the app's identity may do these actions at a scope: true, false, or null when Azure would not say. */
export async function may(scope, ...actions) {
  const key = lower(scope);
  let hit = permissionCache.get(key);
  // One read per scope (the checks of a view ask at once), kept a minute.
  if (!hit || Date.now() - hit.at > PERMISSIONS_MS) {
    hit = { at: Date.now(), sets: arm(`${scope}/providers/Microsoft.Authorization/permissions?api-version=${API.authorization}`, { timeoutMs: 15_000 }).then((r) => r.data?.value ?? [], () => null) };
    permissionCache.set(key, hit);
  }
  const sets = await hit.sets;
  return sets === null ? null : actions.every((action) => allows(sets, action));
}

/** After a change in Azure, or when an administrator checks again: what the identity may do is read again. */
export const forgetPermissions = () => permissionCache.clear();

// ---------- the Communication Services resource ----------

function resourceView(body, fallback) {
  const p = body?.properties ?? {};
  const parsed = parseResourceId(body?.id ?? "") ?? fallback;
  return {
    id: parsed?.id ?? body?.id ?? null,
    name: body?.name ?? parsed?.name ?? null,
    subscriptionId: parsed?.subscriptionId ?? null,
    resourceGroup: parsed?.resourceGroup ?? null,
    endpoint: p.hostName ? `https://${p.hostName}` : "",
    immutableId: p.immutableResourceId ?? "",
    dataLocation: p.dataLocation ?? "",
    linkedDomains: Array.isArray(p.linkedDomains) ? p.linkedDomains : [],
    provisioningState: p.provisioningState ?? null,
    portal: parsed?.id ? portal(parsed.id) : null,
  };
}

/** The resource as Azure Resource Manager has it (throws a readable error when it can't be read). */
export async function readResource(resourceId) {
  const parsed = parseResourceId(resourceId);
  if (!parsed) throw bad("Enter the resource's ID: /subscriptions/<id>/resourceGroups/<group>/providers/Microsoft.Communication/communicationServices/<name> (its Overview › JSON view), or a portal link to it");
  try {
    const { data } = await arm(`${parsed.id}?api-version=${API.communication}`);
    return resourceView(data, parsed);
  } catch (error) {
    if (error.missing || error.denied) throw bad(`${parsed.name}: ${error.missing ? "no Communication Services resource has this ID, or the app's identity can't see it" : "the app's identity may not read it"}. Give the identity Reader (or Contributor) on the resource, or check the ID.`, 409);
    throw bad(`${parsed.name} could not be read: ${error.message}`, 502);
  }
}

/** Every Communication Services resource the app's identity can read, in all its subscriptions (Azure Resource Graph). */
export async function listResources() {
  const rows = await graph(
    "resources | where type =~ 'microsoft.communication/communicationservices' | join kind=leftouter (resourcecontainers | where type =~ 'microsoft.resources/subscriptions' | project subscriptionId, subscriptionName = name) on subscriptionId | project id, name, subscriptionId, subscriptionName, resourceGroup, hostName = tostring(properties.hostName), dataLocation = tostring(properties.dataLocation), immutableResourceId = tostring(properties.immutableResourceId) | order by name asc",
  );
  return rows.map((r) => ({ id: parseResourceId(r.id)?.id ?? r.id, name: r.name, subscriptionId: r.subscriptionId, subscriptionName: r.subscriptionName || null, resourceGroup: r.resourceGroup, endpoint: r.hostName ? `https://${r.hostName}` : "", dataLocation: r.dataLocation || "", immutableId: r.immutableResourceId || "" }));
}

/** The resource behind an endpoint, among the ones the identity can read; null when it isn't one of them. */
export async function findByEndpoint(endpoint) {
  let host;
  try {
    host = lower(new URL(endpoint).host);
  } catch {
    return null;
  }
  const found = (await listResources()).find((r) => r.endpoint && lower(new URL(r.endpoint).host) === host);
  return found ? readResource(found.id) : null;
}

// ---------- phone numbers ----------

function numberView(n) {
  return {
    number: n.phoneNumber,
    country: n.countryCode ?? null,
    dialCode: dialCodeOf(n.countryCode, n.phoneNumber),
    type: n.phoneNumberType ?? null,
    calling: n.capabilities?.calling ?? "none",
    sms: n.capabilities?.sms ?? "none",
    assignment: n.assignmentType ?? null,
    purchasedAt: n.purchaseDate ?? null,
    cost: n.cost?.amount != null ? { amount: n.cost.amount, currency: n.cost.currencyCode ?? null, every: n.cost.billingFrequency ?? null } : null,
  };
}

/** The resource's purchased numbers (its data plane, with the app's identity): this is also the proof it may use the resource. */
export async function listNumbers(endpoint) {
  const base = trimSlash(endpoint);
  const numbers = [];
  let url = `${base}/phoneNumbers?api-version=${API.phoneNumbers}`;
  for (let page = 0; url && page < 10; page++) {
    const { data } = await call(url, { scope: SCOPES.acs, timeoutMs: 15_000 });
    numbers.push(...(data?.phoneNumbers ?? []));
    url = nextUrl(data?.nextLink, base);
  }
  return numbers.map(numberView);
}

/** Whether the app's identity can use the resource: { ok, state, detail, numbers }. */
export async function accessCheck(endpoint) {
  const host = (() => {
    try {
      return new URL(endpoint).host;
    } catch {
      return String(endpoint);
    }
  })();
  try {
    const numbers = await listNumbers(endpoint);
    return { ok: true, state: "ready", detail: `The app's identity uses ${host}: ${numbers.length ? `${numbers.length} phone number${numbers.length === 1 ? "" : "s"}` : "no phone numbers yet"}`, numbers };
  } catch (error) {
    if (error.code === "NoIdentity") return { ok: false, state: "no-identity", detail: error.message, numbers: null };
    if (error.httpStatus === 0) return { ok: false, state: "unreachable", detail: error.message, numbers: null };
    if (error.httpStatus === 401 || error.httpStatus === 403) return { ok: false, state: "denied", detail: `The app's identity may not use ${host} (HTTP ${error.httpStatus}): give it Contributor on the Communication Services resource`, numbers: null };
    return { ok: false, state: "failed", detail: `${host} answered HTTP ${error.httpStatus}${error.message ? `: ${error.message}` : ""}`, numbers: null };
  }
}

// ---------- email ----------

function domainView(body, fallback) {
  const p = body?.properties ?? {};
  const parsed = parseDomainId(body?.id ?? "") ?? fallback;
  const managed = p.domainManagement === "AzureManaged";
  const states = Object.fromEntries(VERIFY.map((k) => [k, p.verificationStates?.[k]?.status ?? (managed ? "Verified" : "NotStarted")]));
  const records = VERIFY.filter((k) => p.verificationRecords?.[k]).map((k) => ({ kind: k, type: p.verificationRecords[k].type ?? null, name: p.verificationRecords[k].name ?? null, value: p.verificationRecords[k].value ?? null, ttl: p.verificationRecords[k].ttl ?? null }));
  return {
    id: parsed?.id ?? body?.id,
    name: body?.name ?? parsed?.name,
    service: parsed?.service ?? null,
    managed,
    management: p.domainManagement ?? null,
    fromDomain: p.fromSenderDomain || p.mailFromSenderDomain || body?.name || parsed?.name,
    dataLocation: locationName(p.dataLocation),
    provisioningState: p.provisioningState ?? null,
    states,
    records,
    verified: states.Domain === "Verified",
    deliverable: SENDS.every((k) => states[k] === "Verified"),
    portal: parsed?.id ? portal(parsed.id) : null,
  };
}

async function readDomain(id, { senders = false } = {}) {
  const parsed = parseDomainId(id);
  if (!parsed) throw failure(400, "BadId", "not an email domain's ID");
  const [{ data }, list] = await Promise.all([arm(`${parsed.id}?api-version=${API.communication}`), senders ? arm(`${parsed.id}/senderUsernames?api-version=${API.communication}`).then((r) => r.data?.value ?? [], (error) => error) : null]);
  const domain = domainView(data, parsed);
  if (senders) {
    if (list instanceof Error) domain.sendersError = explain(list, `read the sender addresses of ${domain.name}`);
    else domain.senders = list.map((s) => ({ username: s.properties?.username ?? s.name, displayName: s.properties?.displayName ?? "", address: `${s.properties?.username ?? s.name}@${domain.fromDomain}` }));
  }
  return domain;
}

/**
 * The resource's email: its linked domains (verification, DNS records, sender addresses), the domains it could link
 * (same data location), the email services a domain can be added to, and what the identity may do with each.
 */
export async function emailView(resource) {
  const linkedIds = new Set(resource.linkedDomains.map(lower));
  const [linked, rows] = await Promise.all([
    Promise.all(resource.linkedDomains.map((id) => readDomain(id, { senders: true }).catch((error) => ({ id, name: parseDomainId(id)?.name ?? id, service: parseDomainId(id)?.service ?? null, error: explain(error, `read ${parseDomainId(id)?.name ?? "a linked domain"}`) })))),
    graph("resources | where type in~ ('microsoft.communication/emailservices', 'microsoft.communication/emailservices/domains') | project id, name, type, subscriptionId, resourceGroup, dataLocation = tostring(properties.dataLocation)").catch((error) => error),
  ]);
  const listed = Array.isArray(rows) ? rows : [];
  const services = listed.filter((r) => lower(r.type) === "microsoft.communication/emailservices").map((r) => ({ ...parseServiceId(r.id), dataLocation: r.dataLocation, portal: portal(r.id) })).filter((s) => s.id);
  const others = listed.filter((r) => lower(r.type) === "microsoft.communication/emailservices/domains" && !linkedIds.has(lower(r.id)));
  const sameRegion = others.filter((r) => place(r.dataLocation) === place(resource.dataLocation)).slice(0, 12);
  const available = await Promise.all(sameRegion.map((r) => readDomain(r.id).catch((error) => ({ id: r.id, name: r.name, error: explain(error, `read ${r.name}`) }))));
  const group = `/subscriptions/${resource.subscriptionId}/resourceGroups/${resource.resourceGroup}`;
  const [link, createService] = await Promise.all([
    may(resource.id, "Microsoft.Communication/communicationServices/write"),
    may(group, "Microsoft.Communication/emailServices/write"),
    ...[...linked, ...available]
      .filter((d) => !d.error)
      .map(async (domain) => {
        const [sender, verify] = await Promise.all([may(domain.id, "Microsoft.Communication/emailServices/domains/senderUsernames/write"), domain.managed ? null : may(domain.id, "Microsoft.Communication/emailServices/domains/initiateVerification/action")]);
        domain.can = { sender, verify };
      }),
    ...services.map(async (service) => {
      service.canAddDomain = await may(service.id, "Microsoft.Communication/emailServices/domains/write");
    }),
  ]);
  return {
    linked,
    available,
    services,
    elsewhere: others.length - sameRegion.length,
    listError: rows instanceof Error ? explain(rows, "list the email services") : null,
    can: { link, createService },
    portal: portal(resource.id, "domains"),
  };
}

const senderCommand = (domain, username, displayName) => `az communication email domain sender-username create --subscription ${domain.service.subscriptionId} --resource-group ${sh(domain.service.resourceGroup)} --email-service-name ${domain.service.name} --domain-name ${domain.name} --sender-username ${sh(username)} --username ${sh(username)} --display-name ${sh(displayName)}`;
const verifyCommand = (domain, type) => `az communication email domain initiate-verification --subscription ${domain.service.subscriptionId} --resource-group ${sh(domain.service.resourceGroup)} --email-service-name ${domain.service.name} --domain-name ${domain.name} --verification-type ${type}`;
const linkCommand = (resource, ids) => `az rest --method patch --url ${sh(`${ARM}${resource.id}?api-version=${API.communication}`)} --body ${sh(JSON.stringify({ properties: { linkedDomains: ids } }))}`;
const serviceCommand = (resource, name) => `az communication email create --subscription ${resource.subscriptionId} --resource-group ${sh(resource.resourceGroup)} --name ${name} --location global --data-location ${sh(resource.dataLocation || "United States")}`;
const domainCommand = (service, managed, name) => `az communication email domain create --subscription ${service.subscriptionId} --resource-group ${sh(service.resourceGroup)} --email-service-name ${service.name} --domain-name ${managed ? "AzureManagedDomain" : name} --location global --domain-management ${managed ? "AzureManaged" : "CustomerManaged"} --user-engmnt-tracking Disabled`;

/** Something the identity may not do: the result says so, with the command an administrator runs instead. */
const forAdmin = (detail, command) => ({ ok: false, blocked: true, detail, command });

/** Links a verified domain to the resource (the identity needs Contributor on the resource). */
export async function linkDomain(resource, domainId) {
  const parsed = parseDomainId(domainId);
  if (!parsed) throw bad("Choose a domain to link");
  if (resource.linkedDomains.some((id) => lower(id) === lower(parsed.id))) return { ok: true, detail: `${parsed.name} is already linked` };
  const domain = await readDomain(parsed.id).catch((error) => {
    throw bad(explain(error, `read ${parsed.name}`), 409);
  });
  if (place(domain.dataLocation) !== place(resource.dataLocation)) throw bad(`${domain.name} keeps its data in ${domain.dataLocation}, the resource in ${resource.dataLocation}: only a domain with the same data location can be linked`, 409);
  if (!domain.verified) throw bad(`${domain.name} is not verified yet: add its DNS records and verify it first`, 409);
  const ids = [...resource.linkedDomains, domain.id];
  if ((await may(resource.id, "Microsoft.Communication/communicationServices/write")) === false) return forAdmin(`The app's identity may not change ${resource.name}: run this, or link it in the portal (Email › Domains)`, linkCommand(resource, ids));
  try {
    await arm(`${resource.id}?api-version=${API.communication}`, { method: "PATCH", body: { properties: { linkedDomains: ids } }, timeoutMs: 60_000 });
  } catch (error) {
    if (error.denied) return forAdmin(explain(error, `change ${resource.name}`), linkCommand(resource, ids));
    throw bad(explain(error, `link ${domain.name}`), 502);
  }
  forgetPermissions();
  return { ok: true, detail: `${domain.name} is linked to ${resource.name}: its sender addresses can send` };
}

/** Adds a sender address (MailFrom username and display name) to a linked domain. */
export async function addSender(resource, { domainId, username, displayName }) {
  const parsed = parseDomainId(domainId);
  if (!parsed || !resource.linkedDomains.some((id) => lower(id) === lower(parsed.id))) throw bad("Choose one of the domains linked to the resource");
  const name = String(username ?? "").trim();
  const display = String(displayName ?? "").replace(/[\r\n\t]+/g, " ").trim().slice(0, 100);
  if (!USERNAME.test(name)) throw bad("The username: letters, numbers, dots, dashes and underscores, e.g. concierge");
  if (!display) throw bad("Enter the name the emails show, e.g. Al Thuraya Concierge");
  const domain = await readDomain(parsed.id).catch((error) => {
    throw bad(explain(error, `read ${parsed.name}`), 409);
  });
  const command = senderCommand(domain, name, display);
  if ((await may(domain.id, "Microsoft.Communication/emailServices/domains/senderUsernames/write")) === false) return forAdmin(`The app's identity may not add sender addresses to ${domain.name}: run this, or add it in the portal (the email service › Domains › ${domain.name} › MailFrom addresses)`, command);
  try {
    await arm(`${domain.id}/senderUsernames/${encodeURIComponent(name.toLowerCase())}?api-version=${API.communication}`, { method: "PUT", body: { properties: { username: name, displayName: display } } });
  } catch (error) {
    if (error.denied) return forAdmin(explain(error, `add a sender address to ${domain.name}`), command);
    throw bad(explain(error, `add ${name}@${domain.fromDomain}`), 502);
  }
  return { ok: true, detail: `${name}@${domain.fromDomain} (“${display}”) can send`, address: `${name}@${domain.fromDomain}` };
}

/**
 * Asks Azure to check one of a custom domain's DNS records (Domain first: a domain is linked once it is verified; then
 * SPF, DKIM and DKIM2 for delivery; DMARC is optional).
 */
export async function verifyDomain({ domainId, type }) {
  const parsed = parseDomainId(domainId);
  if (!parsed) throw bad("Choose the domain to verify");
  if (!VERIFY.includes(type)) throw bad(`Choose what to verify: ${VERIFY.join(", ")}`);
  const domain = { name: parsed.name, service: parsed.service };
  const command = verifyCommand(domain, type);
  if ((await may(parsed.id, "Microsoft.Communication/emailServices/domains/initiateVerification/action")) === false) return forAdmin(`The app's identity may not verify ${parsed.name}: run this, or press Verify in the portal`, command);
  try {
    await arm(`${parsed.id}/initiateVerification?api-version=${API.communication}`, { method: "POST", body: { verificationType: type } });
  } catch (error) {
    if (error.denied) return forAdmin(explain(error, `verify ${parsed.name}`), command);
    throw bad(explain(error, `verify ${parsed.name}'s ${type} record`), 502);
  }
  return { ok: true, detail: `Azure is checking ${parsed.name}'s ${type} record: it says Verified within a few minutes when the DNS record is in place` };
}

/** Adds a domain to an email service: the Azure-managed one (ready at once) or a custom one (verified through DNS). */
export async function addDomain({ serviceId, managed, name }) {
  const service = parseServiceId(serviceId);
  if (!service) throw bad("Choose the email service to add the domain to");
  const domainName = managed ? "AzureManagedDomain" : lower(String(name ?? "").trim().replace(/\.$/, ""));
  if (!managed && !DOMAIN_NAME.test(domainName)) throw bad("Enter the domain, e.g. mail.contoso.com");
  const command = domainCommand(service, managed, domainName);
  if ((await may(service.id, "Microsoft.Communication/emailServices/domains/write")) === false) return forAdmin(`The app's identity may not add domains to ${service.name}: run this, or add it in the portal (the email service › Provision domains)`, command);
  try {
    await arm(`${service.id}/domains/${encodeURIComponent(domainName)}?api-version=${API.communication}`, { method: "PUT", body: { location: "global", properties: { domainManagement: managed ? "AzureManaged" : "CustomerManaged", userEngagementTracking: "Disabled" } }, timeoutMs: 60_000 });
  } catch (error) {
    if (error.denied) return forAdmin(explain(error, `add a domain to ${service.name}`), command);
    throw bad(explain(error, `add ${domainName}`), 502);
  }
  return { ok: true, detail: managed ? `Azure is creating ${service.name}'s Azure-managed domain: link it once it shows (a minute or two)` : `${domainName} is added: put its DNS records in place (they show once Azure has made them), verify them, then link it` };
}

/** Creates an Email Communication Service next to the resource, with the resource's data location. */
export async function createService(resource, { name }) {
  const serviceName = String(name ?? "").trim();
  if (!SERVICE_NAME.test(serviceName)) throw bad("The email service's name: letters, numbers and dashes");
  const group = `/subscriptions/${resource.subscriptionId}/resourceGroups/${resource.resourceGroup}`;
  const command = serviceCommand(resource, serviceName);
  if ((await may(group, "Microsoft.Communication/emailServices/write")) === false) return forAdmin(`The app's identity may not create resources in ${resource.resourceGroup}: run this, or create an Email Communication Service in the portal`, command);
  try {
    await arm(`${group}/providers/Microsoft.Communication/emailServices/${serviceName}?api-version=${API.communication}`, { method: "PUT", body: { location: "global", properties: { dataLocation: resource.dataLocation || "United States" } }, timeoutMs: 60_000 });
  } catch (error) {
    if (error.denied) return forAdmin(explain(error, `create an email service in ${resource.resourceGroup}`), command);
    throw bad(explain(error, `create ${serviceName}`), 502);
  }
  return { ok: true, detail: `Azure is creating ${serviceName}: add a domain to it next` };
}

// ---------- WhatsApp ----------

function templateView(t) {
  const parts = Array.isArray(t.content) ? t.content : Array.isArray(t.content?.components) ? t.content.components : [];
  const part = (type) => parts.find((c) => String(c?.type ?? "").toUpperCase() === type);
  const body = String(part("BODY")?.text ?? "");
  const header = part("HEADER");
  const buttons = part("BUTTONS")?.buttons ?? [];
  const params = new Set([...body.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1])).size;
  const headerNeeds = Boolean(header && ((header.format && String(header.format).toUpperCase() !== "TEXT") || /\{\{/.test(header.text ?? "")));
  const buttonNeeds = buttons.some((b) => /\{\{/.test(`${b.url ?? ""}${b.text ?? ""}`) || String(b.type ?? "").toUpperCase() === "COPY_CODE");
  const status = lower(t.status);
  const reason = status !== "approved" ? `Meta has it as ${status || "unknown"}` : params !== 1 ? `its body takes ${params} values (the update needs one: {{1}})` : headerNeeds ? "its header needs a value or a picture" : buttonNeeds ? "a button needs a value" : null;
  return { name: t.name, language: t.language ?? "", value: `${t.name}:${t.language ?? "en_US"}`, status, body, parameters: params, fits: !reason, reason };
}

/** The WhatsApp channel's templates (Advanced Messaging): which are approved, and which can carry an update. */
export async function whatsappTemplates(endpoint, channelId) {
  const base = trimSlash(endpoint);
  const list = [];
  let url = `${base}/messages/channels/${encodeURIComponent(channelId)}/templates?api-version=${API.messages}`;
  try {
    for (let page = 0; url && page < 10; page++) {
      const { data } = await call(url, { scope: SCOPES.acs, timeoutMs: 15_000 });
      list.push(...(data?.value ?? []));
      url = nextUrl(data?.nextLink, base);
    }
  } catch (error) {
    if (error.httpStatus === 404) return { ok: false, state: "no-channel", detail: `${channelId} is not a WhatsApp channel of this resource (${error.code ?? "not found"}): check the channel registration ID (Advanced Messaging › Channels)`, templates: [] };
    if (error.denied) return { ok: false, state: "denied", detail: `The app's identity may not read the channel's templates (HTTP ${error.httpStatus}): give it Contributor on the resource`, templates: [] };
    return { ok: false, state: "failed", detail: error.message, templates: [] };
  }
  return { ok: true, state: "ready", detail: list.length ? `${list.length} template${list.length === 1 ? "" : "s"}` : "The channel has no templates yet: create one in Meta's WhatsApp Manager", templates: list.map(templateView) };
}

// ---------- incoming events: Event Grid → Storage queues ----------

/** The resource's Event Grid system topic (there is at most one): { id, name, resourceGroup, principalId } or null. */
async function findTopic(resource) {
  let rows = null;
  try {
    rows = await graph(`resources | where type =~ 'microsoft.eventgrid/systemtopics' and tolower(tostring(properties.source)) == ${kql(lower(resource.id))} | project id`, 5);
  } catch {
    rows = null;
  }
  const ids = rows?.map((r) => r.id) ?? [];
  // Just created (Resource Graph shows it a little later), or not listed: the name this app gives it.
  ids.push(`/subscriptions/${resource.subscriptionId}/resourceGroups/${resource.resourceGroup}/providers/Microsoft.EventGrid/systemTopics/${resource.name}-events`);
  for (const id of ids) {
    try {
      const { data } = await arm(`${id}?api-version=${API.eventGrid}`);
      if (lower(data?.properties?.source) !== lower(resource.id)) continue;
      return { id: data.id, name: data.name, resourceGroup: data.id.split("/")[4], principalId: data.identity?.principalId ?? null, identity: lower(data.identity?.type).includes("systemassigned"), provisioningState: data.properties?.provisioningState ?? null, portal: portal(data.id) };
    } catch (error) {
      if (!error.missing) throw error;
    }
  }
  return null;
}

function destinationOf(sub) {
  const p = sub?.properties ?? {};
  const withIdentity = p.deliveryWithResourceIdentity?.destination;
  const dest = withIdentity ?? p.destination;
  if (lower(dest?.endpointType) !== "storagequeue") return null;
  const storageId = dest.properties?.resourceId ?? "";
  return { storageId, account: lower(storageId.split("/").at(-1)), queue: lower(dest.properties?.queueName), identity: Boolean(withIdentity) };
}

function subscriptionView(sub) {
  const types = sub.properties?.filter?.includedEventTypes;
  return {
    name: sub.name,
    id: sub.id,
    types: Array.isArray(types) && types.length ? types : null,
    filtered: Boolean(sub.properties?.filter?.advancedFilters?.length || sub.properties?.filter?.subjectBeginsWith || sub.properties?.filter?.subjectEndsWith),
    provisioningState: sub.properties?.provisioningState ?? null,
    destination: destinationOf(sub),
  };
}

/** Whether the app's identity can read a queue (a peek, which changes nothing): { ok, state, detail }. */
export async function peekQueue(url) {
  const parsed = parseQueueUrl(url);
  if (!parsed) return { ok: false, state: "bad", detail: "not a Storage queue URL" };
  try {
    await call(`${parsed.url}/messages?peekonly=true&numofmessages=1`, { scope: SCOPES.storage, headers: { "x-ms-version": STORAGE_VERSION }, timeoutMs: 15_000 });
    return { ok: true, state: "ok", detail: "The app's identity reads it" };
  } catch (error) {
    if (error.httpStatus === 404) return { ok: false, state: "missing", detail: `${parsed.account} has no queue ${parsed.queue}` };
    if (error.httpStatus === 403 && /AuthorizationFailure/i.test(error.code ?? "")) return { ok: false, state: "network", detail: `${parsed.account}'s firewall does not let the app in (AuthorizationFailure)` };
    if (error.denied) return { ok: false, state: "denied", detail: `The app's identity may not read it (${error.code ?? `HTTP ${error.httpStatus}`}): it needs Storage Queue Data Message Processor` };
    return { ok: false, state: "failed", detail: error.message };
  }
}

/** Storage accounts the identity can read: the ones the queues use, and the others in the resource's subscription. */
async function storageAccounts(resource, names) {
  const rows = await graph(`resources | where type =~ 'microsoft.storage/storageaccounts' and (subscriptionId == ${kql(resource.subscriptionId)}${names.length ? ` or name in~ (${names.map(kql).join(", ")})` : ""}) | project id, name, resourceGroup, queueEndpoint = tostring(properties.primaryEndpoints.queue) | order by name asc`, 100).catch(() => []);
  return rows.map((r) => ({ ...parseStorageId(r.id), queueEndpoint: trimSlash(r.queueEndpoint) || null })).filter((s) => s.id);
}

/** Who holds which role on a storage account (and above it): null when the identity may not read role assignments. */
async function assignmentsOn(storageId) {
  try {
    const { data } = await arm(`${storageId}/providers/Microsoft.Authorization/roleAssignments?api-version=${API.authorization}`);
    return (data?.value ?? []).map((a) => ({ principalId: lower(a.properties?.principalId), role: lower(String(a.properties?.roleDefinitionId ?? "").split("/").at(-1)), scope: lower(a.properties?.scope) }));
  } catch {
    return null;
  }
}

/** Whether a principal holds one of these roles on the queue (on it, on its storage account or above). */
function holds(assignments, principalId, roleIds, storageId, queue) {
  if (!assignments || !principalId) return null;
  const queueScope = `${lower(storageId)}/queueservices/default/queues/${lower(queue)}`;
  const storage = lower(storageId);
  return assignments.some((a) => a.principalId === lower(principalId) && roleIds.includes(a.role) && (a.scope === queueScope || storage === a.scope || storage.startsWith(`${a.scope}/`) || a.scope === "/"));
}

/**
 * The incoming events as they stand: the resource's system topic, and for each kind of event the queue set in the app,
 * the Event Grid subscription that delivers to it (with the right event types), whether the topic may put messages on it
 * and whether the app's identity may read them. With what the identity may create, and the commands for the rest (on
 * `storageId`'s account for kinds of events without a queue yet; by default the one the queues set in the app use).
 */
export async function eventsView(resource, queues, { principalId = null, principalType = "ServicePrincipal", storageId = null } = {}) {
  const topic = await findTopic(resource).catch((error) => ({ error: explain(error, "read the resource's Event Grid system topic") }));
  let subs = [];
  let subsError = null;
  if (topic?.id) {
    try {
      const { data } = await arm(`${topic.id}/eventSubscriptions?api-version=${API.eventGrid}`);
      subs = (data?.value ?? []).map(subscriptionView);
    } catch (error) {
      subsError = explain(error, "read the topic's event subscriptions");
    }
  }
  const configured = Object.fromEntries(ROUTES.map((r) => [r.key, parseQueueUrl(queues?.[r.key])]));
  const names = [...new Set([...Object.values(configured).filter(Boolean).map((q) => q.account), ...subs.map((s) => s.destination?.account).filter(Boolean)])];
  const accounts = await storageAccounts(resource, names);
  const accountOf = (name) => accounts.find((a) => a.name === name) ?? parseStorageId(subs.find((s) => s.destination?.account === name)?.destination.storageId) ?? null;
  const assignments = new Map();
  for (const name of new Set(Object.values(configured).filter(Boolean).map((q) => q.account))) {
    const account = accountOf(name);
    if (account) assignments.set(name, await assignmentsOn(account.id));
  }
  const routes = await Promise.all(
    ROUTES.map(async (route) => {
      const queue = configured[route.key];
      const account = queue ? accountOf(queue.account) : null;
      const delivers = (s) => !s.types || s.types.some((t) => route.events.some((e) => lower(e) === lower(t)));
      const toQueue = queue ? subs.filter((s) => s.destination?.account === queue.account && s.destination?.queue === queue.queue) : [];
      const matching = toQueue.filter(delivers);
      const covered = matching.some((s) => !s.types) ? route.events : [...new Set(matching.flatMap((s) => s.types ?? []))];
      const missingTypes = queue ? route.events.filter((e) => !covered.some((c) => lower(c) === lower(e))) : [];
      // Other events on the same queue are removed unread by the app that reads it.
      const extraTypes = [...new Set(toQueue.flatMap((s) => s.types ?? ["every event"]).filter((t) => !route.events.some((e) => lower(e) === lower(t))))];
      const elsewhere = subs
        .filter((s) => s.destination && !(queue && s.destination.account === queue.account && s.destination.queue === queue.queue) && delivers(s))
        .map((s) => ({ subscription: s.name, url: `https://${s.destination.account}.queue.${queue?.suffix ?? "core.windows.net"}/${s.destination.queue}` }));
      const viaIdentity = matching.some((s) => s.destination?.identity);
      const states = matching.map((s) => lower(s.provisioningState));
      const state = !queue ? "unset" : !topic?.id ? "no-topic" : !matching.length ? "missing" : missingTypes.length ? "partial" : states.includes("failed") ? "failed" : states.some((s) => ["creating", "updating", "awaitingmanualaction"].includes(s)) ? "creating" : "ok";
      return {
        key: route.key,
        label: route.label,
        events: route.events,
        setting: route.setting,
        queue: queue ? { url: queue.url, account: queue.account, queue: queue.queue, storageId: account?.id ?? null } : null,
        state,
        subscriptions: matching.map(({ name, types, filtered, provisioningState }) => ({ name, types, filtered, provisioningState })),
        missingTypes,
        extraTypes,
        elsewhere,
        read: queue ? await peekQueue(queue.url) : null,
        roles: {
          topic: !matching.length ? null : !viaIdentity ? true : holds(assignments.get(queue.account), topic?.principalId, [ROLES.queueSender.id, ROLES.queueContributor.id], account?.id ?? "", queue.queue),
          app: queue ? holds(assignments.get(queue.account), principalId, [ROLES.queueProcessor.id, ROLES.queueContributor.id], account?.id ?? "", queue.queue) : null,
        },
      };
    }),
  );
  const group = `/subscriptions/${resource.subscriptionId}/resourceGroups/${resource.resourceGroup}`;
  const used = routes.map((r) => r.queue?.storageId).find(Boolean) ?? null;
  const target = parseStorageId(storageId)?.id ?? used;
  const [topicWrite, subscriptions, queuesWrite, rolesWrite] = await Promise.all([
    topic?.id ? (topic.identity ? true : may(topic.id, "Microsoft.EventGrid/systemTopics/write")) : may(group, "Microsoft.EventGrid/systemTopics/write"),
    may(topic?.id ?? group, "Microsoft.EventGrid/systemTopics/eventSubscriptions/write"),
    target ? may(target, "Microsoft.Storage/storageAccounts/queueServices/queues/write") : null,
    target ? may(target, "Microsoft.Authorization/roleAssignments/write") : null,
  ]);
  const can = { topic: topicWrite, subscriptions, queues: queuesWrite, roles: rolesWrite };
  const view = {
    topic: topic?.id ? { ...topic, exists: true } : { exists: false, name: `${resource.name}-events`, resourceGroup: resource.resourceGroup, error: topic?.error ?? null },
    subscriptionsError: subsError,
    routes,
    accounts: accounts.map(({ id, name, resourceGroup, queueEndpoint }) => ({ id, name, resourceGroup, queueEndpoint })),
    storageId: target,
    can,
    ready: routes.some((r) => r.queue) && routes.filter((r) => r.queue).every((r) => ["ok", "creating"].includes(r.state) && r.read?.ok),
    portal: portal(resource.id, "events"),
  };
  view.needs = needsOf(view, view.accounts.find((a) => lower(a.id) === lower(target ?? "")) ?? (target ? parseStorageId(target) : null)).map(({ route, ...need }) => ({ ...need, key: route.key, label: route.label }));
  view.commands = eventCommands(resource, view, principalId, principalType);
  return view;
}

const subscriptionBody = (route, storageId, queue, identity) => {
  const destination = { endpointType: "StorageQueue", properties: { resourceId: storageId, queueName: queue, queueMessageTimeToLiveInSeconds: route.ttl } };
  return {
    properties: {
      ...(identity ? { deliveryWithResourceIdentity: { identity: { type: "SystemAssigned" }, destination } } : { destination }),
      filter: { includedEventTypes: route.events },
      eventDeliverySchema: "EventGridSchema",
      retryPolicy: { maxDeliveryAttempts: 30, eventTimeToLiveInMinutes: 1440 },
    },
  };
};

/**
 * What each kind of event still needs: its queue (the one set in the app; for one not set yet, the usual name on
 * `account`), and whether the queue, the Event Grid subscription and each identity's role are missing.
 */
function needsOf(view, account) {
  return ROUTES.map((route) => {
    const r = view.routes.find((x) => x.key === route.key);
    const fresh = !r.queue;
    if (fresh && !account) return null;
    const base = account?.queueEndpoint || (account ? `https://${account.name}.queue.core.windows.net` : null);
    const target = fresh ? { storageId: account.id, account: account.name, queue: route.queue, url: `${base}/${route.queue}` } : { storageId: r.queue.storageId, account: r.queue.account, queue: r.queue.queue, url: r.queue.url };
    const settled = ["ok", "creating"].includes(r.state);
    const need = {
      route,
      ...target,
      fresh,
      queue: target.queue,
      createQueue: fresh || r.read?.state === "missing",
      subscribe: fresh || !settled,
      topicRole: fresh || !settled || r.roles.topic === false,
      appRole: fresh || r.read?.state === "denied" || r.roles.app === false,
    };
    return need.createQueue || need.subscribe || need.topicRole || need.appRole ? need : null;
  }).filter(Boolean);
}

/** The commands (Azure Cloud Shell, Bash) that set up what is missing, in order. */
function eventCommands(resource, view, principalId, principalType) {
  const needs = needsOf(view, view.accounts.find((a) => lower(a.id) === lower(view.storageId ?? "")) ?? (view.storageId ? parseStorageId(view.storageId) : null)).filter((n) => n.storageId);
  if (!needs.length) return "";
  const topicName = view.topic.name;
  const topicGroup = view.topic.resourceGroup ?? resource.resourceGroup;
  const topicId = view.topic.id ?? `/subscriptions/${resource.subscriptionId}/resourceGroups/${topicGroup}/providers/Microsoft.EventGrid/systemTopics/${topicName}`;
  const lines = [`# Incoming events of ${resource.name}: Event Grid puts them on Storage queues the app reads (Azure Cloud Shell, Bash)`, `az account set --subscription ${resource.subscriptionId}`];
  const queues = needs.filter((n) => n.createQueue);
  if (queues.length) lines.push("", "# The queues", ...queues.map((n) => `az rest --method put --url ${sh(`${ARM}${n.storageId}/queueServices/default/queues/${n.queue}?api-version=${API.storage}`)} --body '{"properties":{"metadata":{}}}'`));
  if (!view.topic.id) lines.push("", "# The resource's Event Grid system topic, with its own identity", `az eventgrid system-topic create --name ${topicName} --resource-group ${sh(topicGroup)} --location global --topic-type Microsoft.Communication.CommunicationServices --source ${sh(resource.id)} --mi-system-assigned`);
  else if (!view.topic.identity) lines.push("", "# The system topic's own identity (it puts the events on the queues)", `az eventgrid system-topic update --name ${topicName} --resource-group ${sh(topicGroup)} --mi-system-assigned`);
  const topicRoles = [...new Set(needs.filter((n) => n.topicRole).map((n) => n.storageId))];
  if (topicRoles.length) lines.push("", "# The topic may put messages on the queues", `topic=$(az eventgrid system-topic show --name ${topicName} --resource-group ${sh(topicGroup)} --query identity.principalId --output tsv)`, ...topicRoles.map((id) => `az role assignment create --assignee-object-id "$topic" --assignee-principal-type ServicePrincipal --role ${sh(ROLES.queueSender.name)} --scope ${sh(id)}`));
  const appRoles = [...new Set(needs.filter((n) => n.appRole).map((n) => n.storageId))];
  if (appRoles.length) lines.push("", "# The app may read and remove them", ...appRoles.map((id) => `az role assignment create --assignee-object-id ${principalId ?? "<the app's principal ID>"} --assignee-principal-type ${principalType} --role ${sh(ROLES.queueProcessor.name)} --scope ${sh(id)}`));
  const subscribe = needs.filter((n) => n.subscribe);
  if (subscribe.length) lines.push("", "# One Event Grid subscription for each kind of event", ...subscribe.map((n) => `az rest --method put --url ${sh(`${ARM}${topicId}/eventSubscriptions/${n.queue}?api-version=${API.eventGrid}`)} --body ${sh(JSON.stringify(subscriptionBody(n.route, n.storageId, n.queue, true)))}`));
  const fresh = needs.filter((n) => n.fresh);
  if (fresh.length) lines.push("", "# Then save the queues in Admin › Communications › Incoming events:", ...fresh.map((n) => `#   ${n.route.label}: ${n.url}`));
  return lines.join("\n");
}

/** A role assignment the identity makes (a new identity takes a little while to reach the directory: tried again). */
async function assign(scope, principalId, role, principalType = "ServicePrincipal") {
  const name = assignmentName(scope, principalId, role.id);
  const body = { properties: { roleDefinitionId: `/subscriptions/${scope.split("/")[2]}/providers/Microsoft.Authorization/roleDefinitions/${role.id}`, principalId, principalType } };
  for (let attempt = 0; ; attempt++) {
    try {
      await arm(`${scope}/providers/Microsoft.Authorization/roleAssignments/${name}?api-version=${API.authorization}`, { method: "PUT", body });
      return "granted";
    } catch (error) {
      if (error.code === "RoleAssignmentExists") return "it was there";
      if (error.code === "PrincipalNotFound" && attempt < 3) {
        await sleep(assign.retryMs);
        continue;
      }
      throw error;
    }
  }
}
assign.retryMs = 5000;

/**
 * Creates what the incoming events miss, as far as the identity may: the queues, the system topic with its own
 * identity, the topic's right to put messages on the queues, the app's right to read them, and one Event Grid
 * subscription per kind of event. Returns each step's outcome, the queues to keep in the app, and the commands for
 * what an administrator still has to do.
 */
export async function createEvents(resource, queues, { storageId = null, principalId = null, principalType = "ServicePrincipal" } = {}) {
  forgetPermissions();
  const view = await eventsView(resource, queues, { principalId, principalType, storageId });
  if (storageId && !view.accounts.some((a) => lower(a.id) === lower(parseStorageId(storageId)?.id ?? ""))) throw bad("Choose one of the storage accounts listed");
  const needs = needsOf(view, view.accounts.find((a) => lower(a.id) === lower(view.storageId ?? "")) ?? null);
  if (!needs.length) {
    if (!view.routes.some((r) => r.queue)) throw bad("Choose the storage account the queues go in");
    return { ok: true, steps: [], queues: {}, commands: "", view, detail: "Nothing is missing" };
  }
  const steps = [];
  const run = async (label, fn, what) => {
    try {
      steps.push({ label, status: "done", note: (await fn()) ?? null });
      return true;
    } catch (error) {
      steps.push({ label, status: error.denied ? "blocked" : "failed", note: error.denied ? explain(error, what) : short(error.message) });
      return false;
    }
  };
  const usable = [];
  for (const n of needs) {
    if (!n.storageId) {
      steps.push({ label: `Queue ${n.queue} on ${n.account}`, status: "blocked", note: `The app's identity can't read the storage account ${n.account}: give it Reader on it, or use the commands` });
      continue;
    }
    if (!n.createQueue) {
      usable.push(n);
      continue;
    }
    const made = await run(
      `Queue ${n.queue} on ${n.account}`,
      async () => {
        const at = `${n.storageId}/queueServices/default/queues/${n.queue}?api-version=${API.storage}`;
        try {
          await arm(at);
          return "it was there";
        } catch (error) {
          if (!error.missing) throw error;
        }
        await arm(at, { method: "PUT", body: { properties: { metadata: {} } } });
        return "created";
      },
      `create the queue ${n.queue} on ${n.account}`,
    );
    if (made) usable.push(n);
  }
  let topic = view.topic.exists ? view.topic : null;
  if (usable.some((n) => n.subscribe || n.topicRole) && !topic?.identity) {
    const id = topic?.id ?? `/subscriptions/${resource.subscriptionId}/resourceGroups/${resource.resourceGroup}/providers/Microsoft.EventGrid/systemTopics/${view.topic.name}`;
    await run(
      topic ? `The system topic ${topic.name}'s own identity` : `The Event Grid system topic ${view.topic.name}`,
      async () => {
        const { data } = await arm(`${id}?api-version=${API.eventGrid}`, topic ? { method: "PATCH", body: { identity: { type: "SystemAssigned" } }, timeoutMs: 60_000 } : { method: "PUT", body: { location: "global", identity: { type: "SystemAssigned" }, properties: { source: resource.id, topicType: "Microsoft.Communication.CommunicationServices" } }, timeoutMs: 60_000 });
        let principal = data?.identity?.principalId ?? null;
        for (let i = 0; !principal && i < 5; i++) {
          await sleep(assign.retryMs / 2);
          principal = (await arm(`${id}?api-version=${API.eventGrid}`)).data?.identity?.principalId ?? null;
        }
        const created = !topic;
        topic = { id, name: id.split("/").at(-1), resourceGroup: id.split("/")[4], principalId: principal, identity: Boolean(principal), exists: true };
        return created ? "created, with its own identity" : "its own identity is on";
      },
      topic ? `turn on ${topic.name}'s own identity` : `create the Event Grid system topic ${view.topic.name}`,
    );
  }
  for (const id of new Set(usable.filter((n) => n.topicRole).map((n) => n.storageId))) {
    if (topic?.principalId) await run(`${ROLES.queueSender.name} on ${id.split("/").at(-1)} for the system topic`, () => assign(id, topic.principalId, ROLES.queueSender), `give the system topic ${ROLES.queueSender.name} on ${id.split("/").at(-1)}`);
  }
  for (const id of new Set(usable.filter((n) => n.appRole).map((n) => n.storageId))) {
    if (principalId) await run(`${ROLES.queueProcessor.name} on ${id.split("/").at(-1)} for the app`, () => assign(id, principalId, ROLES.queueProcessor, principalType), `give itself ${ROLES.queueProcessor.name} on ${id.split("/").at(-1)}`);
    else steps.push({ label: `${ROLES.queueProcessor.name} on ${id.split("/").at(-1)} for the app`, status: "blocked", note: "The app's principal ID is not known: use the command" });
  }
  if (topic?.id) {
    let existing = [];
    try {
      existing = ((await arm(`${topic.id}/eventSubscriptions?api-version=${API.eventGrid}`)).data?.value ?? []).map(subscriptionView);
    } catch {
      existing = [];
    }
    for (const n of usable.filter((x) => x.subscribe)) {
      // Never take over a subscription of the same name that delivers somewhere else.
      let name = n.queue;
      for (let i = 2; existing.some((s) => lower(s.name) === lower(name) && !(s.destination?.account === n.account && s.destination?.queue === n.queue)); i++) name = `${n.queue}-${i}`;
      await run(
        `Event Grid subscription ${name}: ${n.route.label.toLowerCase()}`,
        async () => {
          await arm(`${topic.id}/eventSubscriptions/${name}?api-version=${API.eventGrid}`, { method: "PUT", body: subscriptionBody(n.route, n.storageId, n.queue, Boolean(topic.principalId)), timeoutMs: 60_000 });
          return "Azure is creating it";
        },
        `create the Event Grid subscription ${name}`,
      );
    }
  }
  forgetPermissions();
  const kept = Object.fromEntries(usable.filter((n) => n.fresh).map((n) => [n.route.key, n.url]));
  const after = await eventsView(resource, { ...queues, ...kept }, { principalId, principalType }).catch(() => null);
  return { ok: steps.every((s) => s.status === "done"), steps, queues: kept, commands: steps.some((s) => s.status !== "done") ? (after?.commands ?? view.commands) : "", view: after };
}

// ---------- the roles the identity needs ----------

/** The roles the app's identity needs (and those that let it set things up from here), each with its command. */
export function roleAdvice(who, { resource = null, access = null, email = null, events = null } = {}) {
  const assignee = who.principalId ? `--assignee-object-id ${who.principalId} --assignee-principal-type ${who.principalType}` : `--assignee ${who.clientId ?? "<the app's client ID>"}`;
  const command = (role, scope) => `az role assignment create ${assignee} --role ${sh(role)} --scope ${sh(scope)}`;
  const roles = [];
  if (resource?.id) roles.push({ key: "acs", role: "Contributor", scope: resource.id, scopeLabel: resource.name, why: "Calls, texts, WhatsApp and email through the resource, its phone numbers, and linking email domains", needed: true, have: access ? access.ok : null, command: command("Contributor", resource.id) });
  const storages = [...new Set((events?.routes ?? []).map((r) => r.queue?.storageId).filter(Boolean))];
  for (const id of storages) {
    const routes = events.routes.filter((r) => r.queue?.storageId === id);
    roles.push({ key: `queues:${id}`, role: ROLES.queueProcessor.name, scope: id, scopeLabel: id.split("/").at(-1), why: "Reading and removing the incoming events on its queues", needed: true, have: routes.every((r) => r.read?.ok) ? true : routes.some((r) => r.read?.state === "denied") ? false : null, command: command(ROLES.queueProcessor.name, id) });
  }
  for (const service of new Map((email?.linked ?? []).filter((d) => d.service).map((d) => [lower(d.service.id), d.service])).values()) {
    const domains = email.linked.filter((d) => lower(d.service?.id) === lower(service.id));
    roles.push({ key: `email:${service.id}`, role: "Contributor", scope: service.id, scopeLabel: service.name, why: "Adding sender addresses and domains, and verifying domains, from here (without it: the commands shown with each)", needed: false, have: domains.every((d) => d.can?.sender === true) ? true : domains.some((d) => d.can?.sender === false) ? false : null, command: command("Contributor", service.id) });
  }
  if (resource?.id) {
    const group = `/subscriptions/${resource.subscriptionId}/resourceGroups/${resource.resourceGroup}`;
    roles.push({ key: "eventgrid", role: "EventGrid Contributor", scope: group, scopeLabel: resource.resourceGroup, why: "Creating the Event Grid system topic and its subscriptions from here", needed: false, have: events?.can ? events.can.subscriptions : null, command: command("EventGrid Contributor", group) });
    for (const id of storages) roles.push({ key: `rbac:${id}`, role: "Role Based Access Control Administrator", scope: id, scopeLabel: id.split("/").at(-1), why: "Letting the system topic put messages on the queues, from here (one role assignment)", needed: false, have: events?.can?.roles ?? null, command: command("Role Based Access Control Administrator", id) });
  }
  return roles;
}
