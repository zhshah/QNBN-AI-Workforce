import { EventEmitter } from "node:events";
import { config } from "./config.js";
import { getToken } from "./azure.js";
import { settings } from "./settings.js";
import { monitoringAzure } from "./monitoring-settings.js";

/**
 * The Azure resources behind the agents as Azure itself reports them, read with the app's managed identity
 * (Monitoring Reader, read-only): each resource's state and plan (Azure Resource Manager), its availability
 * (Azure Resource Health), its Azure Monitor metrics of the last 24 hours and the last 30 minutes, the alert rules
 * that watch it and the alerts they fired. Nothing here needs a key or a password.
 *
 * Which resources are the deployment's own, never a list in the code: Azure Resource Graph finds the container app by
 * its name, the managed identity by its client ID and the resources the app's endpoints name; everything in their
 * resource groups is then watched, with the resource groups and resources a Global Administrator adds in Admin ›
 * Monitoring & alerts. Each takes its place on the Live architecture by its type and the endpoints the app uses.
 */

const ARM = "https://management.azure.com";
const GRAPH_API = "2022-10-01";
const HEALTH_API = "2025-05-01";
const ALERTS_API = "2025-05-25-preview";
const SLOW_MS = 5 * 60_000; // state, health, alert rules and 24-hour metrics
const FAST_MS = 60_000; // fired alerts and the last 30 minutes of the key metrics
const DISCOVER_MS = 30 * 60_000; // which resources are the deployment's
const MAX_EXTRA = 30;

/** How Azure is reached: the app's own identity (a test replaces both). */
export const azureApi = {
  token: () => getToken("https://management.azure.com/.default"),
  fetch: (url, init) => fetch(url, init),
};

// What each kind of resource is read with: its API version, whether Azure Resource Health covers it, the Azure Monitor
// metrics to read (name → aggregation) and the ones also read for the last 30 minutes.
const TYPES = {
  "microsoft.app/containerapps": { api: "2024-03-01", metrics: { CpuPercentage: "average", MemoryPercentage: "average", Requests: "total", ResponseTime: "average", Replicas: "maximum", RestartCount: "total" }, recent: ["CpuPercentage", "MemoryPercentage", "Requests", "ResponseTime"] },
  "microsoft.app/managedenvironments": { api: "2024-03-01", plan: "Container Apps environment" },
  "microsoft.managedidentity/userassignedidentities": { api: "2023-01-31", plan: "User-assigned managed identity" },
  "microsoft.storage/storageaccounts": { api: "2023-05-01", health: true, metrics: { Transactions: "total", SuccessE2ELatency: "average", Availability: "average", UsedCapacity: "average" } },
  "microsoft.containerregistry/registries": { api: "2023-07-01", metrics: { TotalPullCount: "total", StorageUsed: "average" } },
  "microsoft.operationalinsights/workspaces": { api: "2022-10-01", health: true, metrics: { "Ingestion Volume": "total", "Query Count": "total" } },
  "microsoft.fabric/capacities": { api: "2023-11-01" },
  "microsoft.cognitiveservices/accounts": { api: "2024-10-01", health: true, metrics: { TotalCalls: "total", TotalTokens: "total", Latency: "average" } },
  "microsoft.search/searchservices": { api: "2023-11-01", health: true, metrics: { SearchQueriesPerSecond: "average", SearchLatency: "average", ThrottledSearchQueriesPercentage: "average" } },
  "microsoft.sql/servers/databases": { api: "2021-11-01", health: true, metrics: { dtu_consumption_percent: "average", cpu_percent: "average", storage_percent: "maximum", connection_successful: "total" }, recent: ["dtu_consumption_percent"] },
  "microsoft.communication/communicationservices": { api: "2023-04-01", plan: "Pay-as-you-go", metrics: { APIRequestCallAutomation: "total", APIRequestSMS: "total", APIRequestsAdvancedMessaging: "total", AcsCallAutomationCallbackEvent: "total" } },
  "microsoft.communication/emailservices": { api: "2023-04-01" },
  "microsoft.eventgrid/systemtopics": { api: "2022-06-15", plan: "Event Grid system topic", metrics: { PublishSuccessCount: "total", DeliverySuccessCount: "total", MatchedEventCount: "total", DroppedEventCount: "total" } },
  "microsoft.maps/accounts": { api: "2023-06-01" },
  "microsoft.botservice/botservices": { api: "2022-09-15" },
  "microsoft.keyvault/vaults": { api: "2023-07-01", health: true },
};
// The Voice Live resource's own metrics, and the storage account of the event queues (no file shares to measure).
const KEY_SPEC = {
  foundry: { metrics: { TotalCalls: "total", TotalErrors: "total", TotalTokens: "total", VoiceLiveAudioInputTokens: "total", VoiceLiveAudioOutputTokens: "total", Latency: "average" }, recent: ["TotalCalls", "TotalTokens", "Latency"] },
  queues: { metrics: { Transactions: "total", SuccessE2ELatency: "average", Availability: "average" } },
};

/** Which resources each node on the map stands for (the first is the node's own resource). */
export const NODE_RESOURCES = {
  app: ["app", "environment"],
  identity: ["identity"],
  files: ["files"],
  acr: ["acr"],
  logs: ["logs"],
  voicelive: ["foundry"],
  openai: ["foundry"],
  docintel: ["foundry"],
  embeddings: ["openai"],
  search: ["search"],
  sql: ["sql"],
  "acs-calls": ["acs"],
  "acs-messaging": ["acs"],
  "acs-email": ["email"],
  eventgrid: ["eventgrid", "queues"],
  fabric: ["fabric"],
};
/** The resources watched now, by key (a resource on the map by its node's key, any other by its own). */
export const RESOURCE_KEYS = {};

const lower = (s) => String(s ?? "").toLowerCase();
const eq = (a, b) => Boolean(a) && Boolean(b) && lower(a) === lower(b);
const round = (v, d = 2) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);
const nameOf = (id) => String(id).split("/").at(-1);
/** A resource's type from its ID: Microsoft.Sql/servers/databases for …/providers/Microsoft.Sql/servers/a/databases/b. */
const typeOf = (id) => {
  const [namespace, ...rest] = String(id).split("/providers/").at(-1).split("/");
  return [namespace, ...rest.filter((_, i) => i % 2 === 0)].join("/");
};
const groupOf = (id) => {
  const m = /^\/subscriptions\/([^/]+)\/resourceGroups\/([^/]+)/i.exec(String(id ?? ""));
  return m ? { subscriptionId: m[1], resourceGroup: m[2], key: `${lower(m[1])}/${lower(m[2])}` } : null;
};
const hostOf = (url) => {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
};
const labelOf = (url) => hostOf(url).split(".")[0] || null;
// Names that go into a Resource Graph query: an Azure resource's name, nothing else.
const SAFE = /^[A-Za-z0-9][A-Za-z0-9._()-]{0,99}$/;
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ARM_ID = /^\/subscriptions\/[0-9a-f-]{36}\/resourceGroups\/[-\w.()]{1,90}\/providers\/[A-Za-z][A-Za-z0-9.]*\/[-\w.()/]+$/i;
const kql = (s) => `'${String(s).replace(/['\\]/g, "\\$&")}'`;
const list = (values) => values.map(kql).join(", ");

const REGIONS = { global: "Global", swedencentral: "Sweden Central", uaenorth: "UAE North", uaecentral: "UAE Central", qatarcentral: "Qatar Central", saudiarabiaeast: "Saudi Arabia East", westeurope: "West Europe", northeurope: "North Europe", uksouth: "UK South", ukwest: "UK West", francecentral: "France Central", germanywestcentral: "Germany West Central", switzerlandnorth: "Switzerland North", norwayeast: "Norway East", italynorth: "Italy North", polandcentral: "Poland Central", spaincentral: "Spain Central", israelcentral: "Israel Central", southafricanorth: "South Africa North", eastus: "East US", eastus2: "East US 2", westus: "West US", westus2: "West US 2", westus3: "West US 3", centralus: "Central US", southcentralus: "South Central US", northcentralus: "North Central US", canadacentral: "Canada Central", brazilsouth: "Brazil South", centralindia: "Central India", southindia: "South India", japaneast: "Japan East", koreacentral: "Korea Central", southeastasia: "Southeast Asia", eastasia: "East Asia", australiaeast: "Australia East" };
/** An Azure region as people write it ("swedencentral" → "Sweden Central"). */
export const regionName = (location) => (location ? (REGIONS[lower(location).replace(/\s+/g, "")] ?? String(location)) : null);
/** Where a resource runs: its region, and for a global one (Communication Services) where its data stays. */
const regionOf = (r) => (lower(r.location) === "global" && r.dataLocation ? `Global (data in ${r.dataLocation})` : regionName(r.location));

/** A resource's lifecycle state in one word, from whatever its provider reports. */
function stateOf(body) {
  const p = body?.properties ?? {};
  const raw = p.runningStatus ?? p.status ?? p.state ?? p.statusOfPrimary ?? p.provisioningState ?? (body?.id ? "Succeeded" : null);
  if (!raw || typeof raw !== "string") return null;
  const ok = /^(running|online|active|available|succeeded|ready)$/i.test(raw);
  const label = { succeeded: "Provisioned", available: "Available" }[raw.toLowerCase()] ?? raw[0].toUpperCase() + raw.slice(1);
  return { label, ok, detail: p.provisioningState && p.provisioningState !== raw ? `Provisioning ${p.provisioningState}` : null };
}

/** The plan in words: SKU name and tier, a container app's size, or what the resource is. */
function planOf(body, type) {
  const p = body?.properties ?? {};
  const size = p.template?.containers?.[0]?.resources;
  if (size?.cpu) return `${p.workloadProfileName ?? "Consumption"} · ${size.cpu} vCPU · ${String(size.memory ?? "").replace(/Gi$/, " GiB")}`;
  const s = body?.sku ?? p.currentSku ?? p.sku;
  if (s?.name) return [s.name, s.tier && s.tier !== s.name ? s.tier : null, s.capacity && !/F\d/.test(s.name) ? `capacity ${s.capacity}` : null].filter(Boolean).join(" · ");
  return TYPES[lower(type)]?.plan ?? null;
}

/** A Resource Graph row as a resource body (its state and plan, before Azure Resource Manager is read). */
const rowBody = (row) => ({ id: row.id, location: row.location, kind: row.kind, sku: row.sku, properties: { provisioningState: row.state || undefined, ...(row.cpu ? { template: { containers: [{ resources: { cpu: row.cpu, memory: row.memory } }] } } : {}) } });

/** What the deployment says about its own resources: names from its endpoints, IDs and the identity's client ID. */
function hints() {
  const queues = [config.inbound?.eventsQueue, config.sms?.eventsQueue, config.whatsapp?.eventsQueue].map(hostOf).filter((h) => h.endsWith(".queue.core.windows.net")).map((h) => h.split(".")[0]);
  const safe = (v) => (v && SAFE.test(v) ? v : null);
  return {
    app: safe(process.env.CONTAINER_APP_NAME?.trim()),
    clientId: GUID.test(process.env.AZURE_CLIENT_ID?.trim() ?? "") ? process.env.AZURE_CLIENT_ID.trim().toLowerCase() : null,
    acs: safe(labelOf(config.acs.endpoint)),
    search: safe(labelOf(config.search.endpoint)),
    voiceLive: safe(labelOf(config.voiceLive.endpoint)),
    chat: safe(labelOf(config.chat.endpoint)),
    embeddings: safe(labelOf(config.embeddings.endpoint)),
    docIntel: safe(labelOf(config.docIntel?.endpoint)),
    sqlServer: safe((config.designer.sqlServer || "").split(".")[0]),
    sqlDatabase: safe(config.designer.sqlDatabase),
    queues: [...new Set(queues.filter(safe))],
    senderDomain: lower(String(config.email.sender ?? "").split("@")[1] ?? "") || null,
    voiceLiveId: ARM_ID.test(config.voiceLive.resourceId ?? "") ? config.voiceLive.resourceId : null,
    subscription: GUID.test(process.env.AZURE_SUBSCRIPTION_ID?.trim() ?? "") ? process.env.AZURE_SUBSCRIPTION_ID.trim() : null,
    resourceGroup: safe(process.env.AZURE_RESOURCE_GROUP?.trim()),
  };
}

// The resources whose resource groups are the deployment's own (an AI resource may live in a shared group: only itself).
const OWN_GROUP = new Set(["microsoft.app/containerapps", "microsoft.managedidentity/userassignedidentities", "microsoft.communication/communicationservices", "microsoft.search/searchservices", "microsoft.sql/servers", "microsoft.storage/storageaccounts"]);

/** The Resource Graph query that finds the deployment's resources from its hints. */
export function anchorQuery(h) {
  const ai = [...new Set([h.voiceLive, h.chat, h.embeddings, h.docIntel].filter(Boolean))];
  const terms = [
    h.app && `(type =~ 'microsoft.app/containerapps' and name =~ ${kql(h.app)})`,
    h.clientId && `(type =~ 'microsoft.managedidentity/userassignedidentities' and tostring(properties.clientId) =~ ${kql(h.clientId)})`,
    h.acs && `(type =~ 'microsoft.communication/communicationservices' and name =~ ${kql(h.acs)})`,
    h.search && `(type =~ 'microsoft.search/searchservices' and name =~ ${kql(h.search)})`,
    ai.length && `(type =~ 'microsoft.cognitiveservices/accounts' and (name in~ (${list(ai)}) or tostring(properties.customSubDomainName) in~ (${list(ai)})))`,
    h.sqlServer && `(type =~ 'microsoft.sql/servers' and name =~ ${kql(h.sqlServer)})`,
    h.queues.length && `(type =~ 'microsoft.storage/storageaccounts' and name in~ (${list(h.queues)}))`,
  ].filter(Boolean);
  return terms.length ? `resources\n| where ${terms.join("\n   or ")}\n| project id, name, type, subscriptionId, resourceGroup` : null;
}

/** The Resource Graph query that lists the resource groups' resources and the single resources, with what is needed. */
export function listQuery(groups, ids) {
  const bySub = new Map();
  for (const g of groups) bySub.set(lower(g.subscriptionId), [...(bySub.get(lower(g.subscriptionId)) ?? []), g.resourceGroup]);
  const terms = [...[...bySub].map(([sub, rgs]) => `(subscriptionId =~ ${kql(sub)} and resourceGroup in~ (${list(rgs)}))`), ids.length && `id in~ (${list(ids)})`].filter(Boolean);
  if (!terms.length) return null;
  return `resources
| where ${terms.join(" or ")}
| project id, name, type, kind, location, subscriptionId, resourceGroup, sku,
  state = coalesce(tostring(properties.runningStatus), tostring(properties.status), tostring(properties.state), tostring(properties.provisioningState)),
  source = tostring(properties.source), linkedDomains = properties.linkedDomains, clientId = tostring(properties.clientId), principalId = tostring(properties.principalId),
  environmentId = tostring(properties.managedEnvironmentId), customerId = tostring(properties.customerId), dataLocation = tostring(properties.dataLocation),
  logsCustomerId = tostring(properties.appLogsConfiguration.logAnalyticsConfiguration.customerId), subdomain = tostring(properties.customSubDomainName),
  cpu = todouble(properties.template.containers[0].resources.cpu), memory = tostring(properties.template.containers[0].resources.memory)
| limit 1000`;
}

const assignmentsQuery = (principalId) => `authorizationresources
| where type =~ 'microsoft.authorization/roleassignments' and tostring(properties.principalId) =~ ${kql(principalId)}
| extend roleGuid = tolower(extract('([0-9a-fA-F-]{36})$', 1, tostring(properties.roleDefinitionId))), scope = tostring(properties.scope)
| join kind=leftouter (authorizationresources | where type =~ 'microsoft.authorization/roledefinitions' | extend roleGuid = tolower(name), roleName = tostring(properties.roleName) | summarize roleName = any(roleName) by roleGuid) on roleGuid
| project scope, roleName`;

// Resources in a resource group that are not services to watch: alert rules, dashboards, a server's own master database…
const NOISE = [/^microsoft\.insights\/(?!components$)/, /^microsoft\.alertsmanagement\//, /^microsoft\.portal\//, /\/domains$/, /^microsoft\.sql\/servers$/, /^microsoft\.managedidentity\//, /^microsoft\.network\/networkwatchers/, /^microsoft\.app\/managedenvironments\//, /^microsoft\.operationsmanagement\//, /^microsoft\.web\/connections$/];
const isNoise = (row) => NOISE.some((p) => p.test(lower(row.type))) || (lower(row.type) === "microsoft.sql/servers/databases" && eq(row.name, "master"));

/**
 * Each resource's place: the container app by its name, the identity by its client ID, the AI resources, Search, SQL,
 * Communication Services and the event queues by the endpoints the app uses, the rest by type in the app's own resource
 * group. What is left (and not noise) is watched as it is. Returns key → row.
 */
export function assign(rows, h) {
  const out = new Map();
  const of = (type) => rows.filter((r) => lower(r.type) === type);
  const single = (items) => (items.length === 1 ? items[0] : null);
  const named = (items, ...names) => items.find((r) => names.filter(Boolean).some((n) => eq(r.name, n) || eq(r.subdomain, n))) ?? null;
  const take = (key, row) => row && !out.has(key) && out.set(key, row);
  const app = named(of("microsoft.app/containerapps"), h.app) ?? single(of("microsoft.app/containerapps"));
  take("app", app);
  const home = app ? groupOf(app.id)?.key : null;
  const near = (items) => (home ? items.find((r) => groupOf(r.id)?.key === home) : null) ?? single(items);
  const environment = of("microsoft.app/managedenvironments").find((r) => eq(r.id, app?.environmentId)) ?? near(of("microsoft.app/managedenvironments"));
  take("environment", environment);
  take("identity", h.clientId ? of("microsoft.managedidentity/userassignedidentities").find((r) => eq(r.clientId, h.clientId)) : null);
  const storage = of("microsoft.storage/storageaccounts");
  const queues = storage.find((r) => h.queues.some((q) => eq(r.name, q))) ?? null;
  take("queues", queues);
  take("files", (home ? storage.find((r) => r !== queues && groupOf(r.id)?.key === home) : null) ?? (storage.length === 1 ? storage[0] : queues));
  take("acr", near(of("microsoft.containerregistry/registries")));
  const workspaces = of("microsoft.operationalinsights/workspaces");
  take("logs", workspaces.find((r) => eq(r.customerId, environment?.logsCustomerId)) ?? near(workspaces));
  take("fabric", near(of("microsoft.fabric/capacities")));
  const ai = of("microsoft.cognitiveservices/accounts");
  const foundry = named(ai, h.voiceLive) ?? ai.find((r) => eq(r.id, h.voiceLiveId)) ?? null;
  take("foundry", foundry);
  // The embeddings' resource (the map's "Azure OpenAI embeddings"), else the chat model's, else the Voice Live one.
  take("openai", named(ai, h.embeddings) ?? named(ai, h.chat) ?? foundry);
  take("search", named(of("microsoft.search/searchservices"), h.search) ?? near(of("microsoft.search/searchservices")));
  const databases = of("microsoft.sql/servers/databases").filter((r) => !eq(r.name, "master"));
  take("sql", (h.sqlServer && h.sqlDatabase ? databases.find((r) => lower(r.id).endsWith(`/servers/${lower(h.sqlServer)}/databases/${lower(h.sqlDatabase)}`)) : null) ?? single(databases));
  const acs = named(of("microsoft.communication/communicationservices"), h.acs) ?? single(of("microsoft.communication/communicationservices"));
  take("acs", acs);
  // The email service is the one whose domain sends the agents' email (an Azure-managed domain for *.azurecomm.net).
  const linked = (Array.isArray(acs?.linkedDomains) ? acs.linkedDomains : []).map(String);
  const domain = linked.find((d) => h.senderDomain && (eq(nameOf(d), h.senderDomain) || (h.senderDomain.endsWith(".azurecomm.net") && eq(nameOf(d), "AzureManagedDomain")))) ?? linked[0] ?? null;
  const emailService = domain ? domain.split(/\/domains\//i)[0] : null;
  take("email", of("microsoft.communication/emailservices").find((r) => eq(r.id, emailService)) ?? near(of("microsoft.communication/emailservices")));
  take("eventgrid", of("microsoft.eventgrid/systemtopics").find((r) => acs && eq(r.source, acs.id)) ?? near(of("microsoft.eventgrid/systemtopics")));
  take("maps", near(of("microsoft.maps/accounts")));
  take("bot", near(of("microsoft.botservice/botservices")));
  const used = new Set([...out.values()].map((r) => lower(r.id)));
  let extra = 0;
  for (const r of rows) {
    if (used.has(lower(r.id)) || isNoise(r) || extra >= MAX_EXTRA) continue;
    used.add(lower(r.id));
    let key = `extra:${lower(r.name)}`;
    for (let n = 2; out.has(key); n++) key = `extra:${lower(r.name)}-${n}`;
    out.set(key, r);
    extra += 1;
  }
  return out;
}

class CloudHealth extends EventEmitter {
  // key → { id, row, source }: what is watched; lower-case ID → what Azure said about it.
  #watch = new Map();
  #states = new Map();
  #groups = [];
  #rules = [];
  #alerts = [];
  #at = { slow: null, fast: null, discovered: null };
  #discovery = { at: null, ok: null, error: null, note: "Not read yet", found: 0 };
  #assignments = null;
  #error = null;
  #timers = [];
  #started = false;
  // Increases each time the resources watched change (the Live architecture draws its map again).
  version = 0;

  start() {
    if (this.#started) return;
    this.#started = true;
    const fail = (error) => (this.#error = String(error?.message ?? error).slice(0, 200));
    settings.on("change", ({ id }) => {
      if (id === "monitoring.azure") this.refresh().catch(fail);
    });
    setTimeout(() => this.refresh().catch(fail), 12_000).unref();
    this.#timers.push(
      setInterval(() => this.#discover().catch(fail), DISCOVER_MS),
      setInterval(() => this.#readSlow().catch(fail), SLOW_MS),
      setInterval(() => this.#readFast().catch(fail), FAST_MS),
    );
    this.#timers.forEach((t) => t.unref());
  }

  /** Finds the resources again and reads them now (a change in Admin › Monitoring & alerts). */
  async refresh() {
    await this.#discover();
    await this.#readSlow();
    await this.#readFast();
  }

  async #arm(path, { method = "GET", body = null } = {}) {
    const token = await azureApi.token();
    const response = await azureApi.fetch(`${ARM}${path}`, { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20_000) });
    if (!response.ok) {
      const detail = await response.json().then((b) => b?.error?.message ?? null, () => null);
      const error = new Error(response.status === 403 ? "not granted to the app's identity" : response.status === 404 ? "not found" : `HTTP ${response.status}${detail ? `: ${String(detail).slice(0, 160)}` : ""}`);
      error.status = response.status;
      throw error;
    }
    return response.json();
  }

  async #graph(query) {
    const body = await this.#arm(`/providers/Microsoft.ResourceGraph/resources?api-version=${GRAPH_API}`, { method: "POST", body: { query, options: { resultFormat: "objectArray", $top: 1000 } } });
    return Array.isArray(body?.data) ? body.data : [];
  }

  #watching() {
    return monitoringAzure.value("watch");
  }

  /**
   * Which resources are the deployment's: the hints' resources (Resource Graph), their resource groups and the ones
   * added in Admin, listed with Resource Graph (or each group with Azure Resource Manager when Resource Graph refuses).
   */
  async #discover() {
    const s = monitoringAzure.get();
    const at = new Date().toISOString();
    if (!s.watch) return this.#use(new Map(), [], { at, ok: true, error: null, note: "Not watched (Admin › Monitoring & alerts)", found: 0, off: true });
    const h = hints();
    const groups = new Map();
    const addGroup = (g) => g && groups.set(g.key, { subscriptionId: g.subscriptionId, resourceGroup: g.resourceGroup });
    let anchors = [];
    let graph = true;
    let error = null;
    const notes = [];
    if (s.discover) {
      const query = anchorQuery(h);
      if (query) {
        try {
          anchors = await this.#graph(query);
        } catch (e) {
          graph = false;
          error = `Azure Resource Graph: ${e.message}`;
        }
      }
      for (const r of anchors) if (OWN_GROUP.has(lower(r.type))) addGroup(groupOf(r.id));
      if (h.subscription && h.resourceGroup) addGroup(groupOf(`/subscriptions/${h.subscription}/resourceGroups/${h.resourceGroup}`));
    }
    for (const id of s.resourceGroups) addGroup(groupOf(id));
    const inGroup = (id) => groups.has(groupOf(id)?.key);
    const singles = [...new Set([...(s.discover ? [h.voiceLiveId, ...anchors.map((r) => r.id)] : []), ...s.resources].filter((id) => id && ARM_ID.test(id) && !inGroup(id)))];
    let rows = [];
    const query = listQuery([...groups.values()], singles);
    if (graph && query) {
      try {
        rows = await this.#graph(query);
      } catch (e) {
        graph = false;
        error = `Azure Resource Graph: ${e.message}`;
      }
    }
    if (!graph) {
      // Without Resource Graph: each resource group from Azure Resource Manager, and the single resources as they are.
      rows = [];
      for (const g of groups.values()) {
        try {
          const body = await this.#arm(`/subscriptions/${g.subscriptionId}/resourceGroups/${encodeURIComponent(g.resourceGroup)}/resources?api-version=2021-04-01`);
          rows.push(...(body.value ?? []).map((r) => ({ id: r.id, name: r.name, type: r.type, kind: r.kind ?? null, location: r.location ?? null, sku: r.sku ?? null })));
        } catch (e) {
          notes.push(`${g.resourceGroup}: ${e.message}`);
        }
      }
      for (const id of singles) if (!rows.some((r) => eq(r.id, id))) rows.push({ id, name: nameOf(id), type: typeOf(id) });
    }
    const assigned = assign(rows, h);
    // The identity's role assignments, for the Trust center (Resource Graph shows the ones its reader may see).
    const identity = assigned.get("identity");
    if (graph && GUID.test(identity?.principalId ?? "")) {
      try {
        this.#assignments = { at, items: (await this.#graph(assignmentsQuery(identity.principalId))).filter((a) => a.scope && a.roleName).map((a) => ({ scope: a.scope, role: a.roleName })) };
      } catch {
        // The resources still count: the Trust center then shows the grants the deployment makes.
      }
    }
    const status = {
      at,
      ok: !error && !notes.length,
      error: error ?? (notes.length ? notes.join(" · ").slice(0, 300) : null),
      note: !s.discover ? "Only the resource groups and resources added here" : groups.size ? null : "No resource group of the deployment was found: add them here",
      found: assigned.size,
      via: graph ? "Azure Resource Graph" : "Azure Resource Manager",
    };
    this.#use(assigned, [...groups.values()], status);
  }

  /** The resources watched from now on: their states carry over, new ones start from what Resource Graph said. */
  #use(assigned, groups, status) {
    const before = [...this.#watch].map(([k, w]) => `${k}=${lower(w.id)}`).join("|");
    this.#watch = new Map([...assigned].map(([key, row]) => [key, { id: row.id, row }]));
    this.#groups = groups;
    this.#discovery = status;
    this.#at.discovered = status.at;
    for (const key of Object.keys(RESOURCE_KEYS)) delete RESOURCE_KEYS[key];
    for (const [key, w] of this.#watch) RESOURCE_KEYS[key] = w.id;
    const ids = new Set([...this.#watch.values()].map((w) => lower(w.id)));
    for (const id of [...this.#states.keys()]) if (!ids.has(id)) this.#states.delete(id);
    for (const w of this.#watch.values()) {
      const id = lower(w.id);
      const out = this.#states.get(id) ?? { id: w.id, name: w.row.name ?? nameOf(w.id), type: typeOf(w.id) };
      // Resource Graph's view until Azure Resource Manager is read (and for the kinds it has no API version for).
      if (w.row.state !== undefined || w.row.sku || w.row.cpu) {
        if (!out.armAt) {
          out.state = stateOf(rowBody(w.row));
          out.plan = planOf(rowBody(w.row), w.row.type);
        }
      }
      out.location ??= w.row.location ?? null;
      out.resourceGroup = groupOf(w.id)?.resourceGroup ?? null;
      out.subscriptionId = groupOf(w.id)?.subscriptionId ?? null;
      out.principalId = w.row.principalId || out.principalId || null;
      out.clientId = w.row.clientId || out.clientId || null;
      out.dataLocation = w.row.dataLocation || out.dataLocation || null;
      this.#states.set(id, out);
    }
    const after = [...this.#watch].map(([k, w]) => `${k}=${lower(w.id)}`).join("|");
    if (before !== after) {
      this.version += 1;
      this.emit("change");
    }
  }

  /** The resources to read: each one once, with the keys it stands for. */
  #unique() {
    const byId = new Map();
    for (const [key, w] of this.#watch) {
      const id = lower(w.id);
      if (!byId.has(id)) byId.set(id, { id: w.id, keys: [], type: lower(w.row.type ?? typeOf(w.id)) });
      byId.get(id).keys.push(key);
    }
    return [...byId.values()].map((r) => {
      const base = TYPES[r.type] ?? {};
      const own = r.keys.map((k) => KEY_SPEC[k]).find(Boolean) ?? {};
      return { ...r, api: base.api ?? null, health: Boolean(base.health), metrics: own.metrics ?? base.metrics ?? null, recent: own.recent ?? base.recent ?? null };
    });
  }

  async #metrics(id, metrics, { timespan, interval }) {
    const names = Object.keys(metrics);
    const body = await this.#arm(`${id}/providers/microsoft.insights/metrics?api-version=2023-10-01&metricnames=${names.map(encodeURIComponent).join(",")}&aggregation=Total,Average,Maximum&interval=${interval}&timespan=${timespan}`);
    const values = {};
    for (const m of body.value ?? []) {
      const agg = metrics[m.name.value] ?? "average";
      const points = (m.timeseries?.[0]?.data ?? []).map((d) => d[agg] ?? null);
      const known = points.filter((v) => v != null);
      values[m.name.value] = {
        unit: m.unit,
        agg,
        series: points.map((v) => (v == null ? 0 : round(v))),
        day: agg === "total" ? Math.round(known.reduce((s, v) => s + v, 0)) : known.length ? round(known.reduce((s, v) => s + v, 0) / known.length) : null,
        last: known.length ? round(known.at(-1)) : null,
        peak: known.length ? round(Math.max(...known)) : null,
      };
    }
    return values;
  }

  /** Every five minutes: each resource's state, Resource Health and 24-hour metrics, and the alert rules. */
  async #readSlow() {
    if (!this.#watching() || !this.#watch.size) return;
    await Promise.all(
      this.#unique().map(async (r) => {
        const out = this.#states.get(lower(r.id));
        if (!out) return;
        const [body, health, metrics] = await Promise.all([
          r.api ? this.#arm(`${r.id}?api-version=${r.api}`).catch((error) => ({ error })) : null,
          r.health ? this.#arm(`${r.id}/providers/Microsoft.ResourceHealth/availabilityStatuses/current?api-version=${HEALTH_API}`).catch((error) => ({ error })) : null,
          r.metrics ? this.#metrics(r.id, r.metrics, { timespan: "PT24H", interval: "PT1H" }).catch((error) => ({ error })) : null,
        ]);
        if (body?.error) out.stateError = body.error.message;
        else if (body) {
          out.state = stateOf(body);
          out.plan = planOf(body, r.type);
          out.location = body.location ?? out.location ?? null;
          out.kind = body.kind ?? null;
          out.tags = body.tags ? Object.keys(body.tags).length : 0;
          out.principalId = body.properties?.principalId ?? out.principalId ?? null;
          out.clientId = body.properties?.clientId ?? out.clientId ?? null;
          out.dataLocation = body.properties?.dataLocation ?? out.dataLocation ?? null;
          out.stateError = null;
          out.armAt = new Date().toISOString();
        }
        if (health) {
          out.health = health.error
            ? { state: "Unknown", summary: `Resource Health: ${health.error.message}`, since: null }
            : { state: health.properties?.availabilityState ?? "Unknown", summary: health.properties?.summary ?? null, reason: health.properties?.reasonType ?? null, since: health.properties?.occuredTime ?? health.properties?.occurredTime ?? null, checked: health.properties?.reportedTime ?? null };
        }
        if (metrics) out.metrics = metrics.error ? { error: metrics.error.message } : { values: metrics };
      }),
    );
    // The alert rules that watch the solution: metric alerts on single resources, activity-log alerts on the estate.
    const rules = [];
    for (const g of this.#groups) {
      const scope = `/subscriptions/${g.subscriptionId}/resourceGroups/${encodeURIComponent(g.resourceGroup)}`;
      const [metric, activity] = await Promise.all([
        this.#arm(`${scope}/providers/Microsoft.Insights/metricAlerts?api-version=2018-03-01`).catch(() => ({ value: [] })),
        this.#arm(`${scope}/providers/Microsoft.Insights/activityLogAlerts?api-version=2020-10-01`).catch(() => ({ value: [] })),
      ]);
      for (const rule of metric.value ?? []) {
        const criterion = rule.properties?.criteria?.allOf?.[0];
        rules.push({
          name: rule.name,
          kind: "Metric alert",
          severity: rule.properties?.severity ?? null,
          enabled: rule.properties?.enabled !== false,
          description: rule.properties?.description ?? "",
          condition: criterion ? `${criterion.timeAggregation ?? ""} ${criterion.metricName} ${{ GreaterThan: ">", LessThan: "<", GreaterThanOrEqual: "≥", LessThanOrEqual: "≤" }[criterion.operator] ?? criterion.operator} ${criterion.threshold}`.trim() : null,
          window: rule.properties?.windowSize ?? null,
          scopes: (rule.properties?.scopes ?? []).map(lower),
        });
      }
      for (const rule of activity.value ?? []) {
        const category = rule.properties?.condition?.allOf?.find((c) => c.field === "category")?.equals ?? null;
        rules.push({ name: rule.name, kind: category === "ServiceHealth" ? "Service Health alert" : category === "ResourceHealth" ? "Resource Health alert" : "Activity log alert", severity: null, enabled: rule.properties?.enabled !== false, description: rule.properties?.description ?? "", condition: category ? `Any ${category} event` : null, window: null, scopes: (rule.properties?.scopes ?? []).map(lower), estate: true });
      }
    }
    this.#rules = rules;
    this.#at.slow = new Date().toISOString();
    this.#error = null;
  }

  /** Every minute: the alerts Azure Monitor fired (last 7 days) and the last 30 minutes of the key metrics. */
  async #readFast() {
    if (!this.#watching() || !this.#watch.size) return;
    const alerts = [];
    for (const g of this.#groups) {
      const body = await this.#arm(`/subscriptions/${g.subscriptionId}/resourceGroups/${encodeURIComponent(g.resourceGroup)}/providers/Microsoft.AlertsManagement/alerts?api-version=${ALERTS_API}&timeRange=7d`).catch(() => ({ value: [] }));
      for (const a of body.value ?? []) {
        const e = a.properties?.essentials ?? {};
        alerts.push({
          name: e.alertRule ? nameOf(e.alertRule) : a.name,
          severity: e.severity ?? null,
          condition: e.monitorCondition ?? null,
          state: e.alertState ?? null,
          target: lower(e.targetResource),
          targetName: e.targetResourceName ?? nameOf(e.targetResource ?? ""),
          startedAt: e.startDateTime ?? null,
          resolvedAt: e.monitorConditionResolvedDateTime ?? null,
          signal: e.signalType ?? null,
          description: a.properties?.context?.context?.description ?? e.description ?? "",
        });
      }
    }
    this.#alerts = alerts.sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)));
    await Promise.all(
      this.#unique()
        .filter((r) => r.recent && r.metrics)
        .map(async (r) => {
          const pick = Object.fromEntries(r.recent.map((m) => [m, r.metrics[m]]));
          const values = await this.#metrics(r.id, pick, { timespan: "PT30M", interval: "PT1M" }).catch(() => null);
          const out = this.#states.get(lower(r.id));
          if (values && out) out.recent = values;
        }),
    );
    this.#at.fast = new Date().toISOString();
  }

  #firing(id) {
    return this.#alerts.filter((a) => a.target === lower(id) && a.condition === "Fired" && a.state !== "Closed");
  }

  /** One resource as the map shows it. */
  resource(key) {
    const w = this.#watch.get(key);
    const r = w ? this.#states.get(lower(w.id)) : null;
    if (!r) return null;
    const id = lower(w.id);
    const rules = this.#rules.filter((rule) => rule.scopes.includes(id));
    const fired = this.#alerts.filter((a) => a.target === id);
    return {
      key,
      id: w.id,
      name: r.name,
      type: r.type,
      portal: `https://portal.azure.com/#@${config.tenantId ?? ""}/resource${w.id}/overview`,
      location: r.location ?? null,
      region: regionOf(r),
      resourceGroup: r.resourceGroup ?? null,
      plan: r.plan ?? null,
      kind: r.kind ?? null,
      state: r.state ?? null,
      stateError: r.stateError ?? null,
      health: r.health ?? null,
      metrics: r.metrics ?? null,
      recent: r.recent ?? null,
      alerts: {
        rules: rules.map(({ scopes, ...rule }) => rule),
        firing: this.#firing(w.id),
        last7d: fired.length,
        recent: fired.slice(0, 5),
      },
    };
  }

  /** The resources behind one node on the map. */
  forNode(nodeId) {
    const keys = NODE_RESOURCES[nodeId];
    return keys ? keys.map((k) => this.resource(k)).filter(Boolean) : [];
  }

  /** What the Live architecture and the Trust center write about a resource: its name, region, plan and group. */
  info(key) {
    const w = this.#watch.get(key);
    const r = w ? this.#states.get(lower(w.id)) : null;
    return r ? { key, id: w.id, name: r.name, type: r.type, location: r.location ?? null, region: regionOf(r), plan: r.plan ?? null, resourceGroup: r.resourceGroup ?? null, subscriptionId: r.subscriptionId ?? null, running: r.state?.ok ?? null, principalId: r.principalId ?? null, clientId: r.clientId ?? null } : null;
  }

  /** The app's managed identity as Azure knows it (null until it is found). */
  identity() {
    return this.info("identity");
  }

  /** The app identity's role assignments as Resource Graph shows them ({ at, items: [{ scope, role }] }), or null. */
  roleAssignments() {
    return this.#assignments;
  }

  /** The resource groups watched. */
  groups() {
    return this.#groups.map((g) => ({ ...g }));
  }

  /** Admin › Monitoring & alerts: whether Azure is watched, how the resources were found, and each one as it stands. */
  monitoring() {
    const resources = [...new Set([...this.#watch.keys()])].map((k) => this.resource(k)).filter(Boolean);
    const seen = new Set();
    return {
      watching: this.#watching(),
      discovery: { ...this.#discovery },
      error: this.#error,
      at: { ...this.#at },
      groups: this.groups(),
      resources: resources
        .filter((r) => !seen.has(lower(r.id)) && seen.add(lower(r.id)))
        .map((r) => ({ key: r.key, id: r.id, name: r.name, type: r.type, region: r.region, resourceGroup: r.resourceGroup, plan: r.plan, state: r.state?.label ?? null, running: r.state?.ok ?? null, health: r.health?.state ?? null, healthSummary: r.health?.summary ?? null, firing: r.alerts.firing.length, portal: r.portal })),
    };
  }

  /** The estate-wide view: health counts, alert rules, alerts firing and when Azure was last read. */
  summary() {
    const seen = new Set();
    const all = [...this.#watch.keys()].map((k) => this.resource(k)).filter((r) => r && !seen.has(lower(r.id)) && seen.add(lower(r.id)));
    const health = { Available: 0, Degraded: 0, Unavailable: 0, Unknown: 0 };
    for (const r of all) if (r.health) health[r.health.state in health ? r.health.state : "Unknown"]++;
    const firing = this.#alerts.filter((a) => a.condition === "Fired" && a.state !== "Closed");
    return {
      at: this.#at,
      error: this.#error ?? (this.#discovery.ok === false ? this.#discovery.error : null),
      watching: this.#watching(),
      discovery: { ...this.#discovery },
      groups: this.#groups.map((g) => g.resourceGroup),
      resources: all.length,
      running: all.filter((r) => r.state?.ok).length,
      health,
      healthCovered: all.filter((r) => r.health).length,
      unavailable: all.filter((r) => r.health?.state === "Unavailable").map((r) => ({ name: r.name, summary: r.health.summary })),
      degraded: all.filter((r) => r.health?.state === "Degraded" || r.state?.ok === false).map((r) => ({ name: r.name, summary: r.health?.state === "Degraded" ? r.health.summary : `${r.state.label}` })),
      rules: this.#rules.map(({ scopes, ...rule }) => ({ ...rule, targets: scopes.map(nameOf) })),
      firing,
      fired7d: this.#alerts.length,
      recentAlerts: this.#alerts.slice(0, 8),
    };
  }
}

export const cloudHealth = new CloudHealth();
