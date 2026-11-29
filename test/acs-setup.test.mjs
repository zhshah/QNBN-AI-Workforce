// Admin › Communications sets up Azure Communication Services end to end (server/acs-setup.js, server/routes/
// communications.js): connecting a resource reads it from Azure (its endpoint and immutable ID are never typed), the
// checklist reads each step live, numbers are chosen from the resource's own, email domains and senders are changed
// through Azure when the app's identity may and given as exact commands when it may not, and the incoming events' queues
// and Event Grid routes are created in order. Everything Azure answers comes from a fake: nothing reaches Azure.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = (name) => path.join(os.tmpdir(), `acs-setup-${process.pid}-${name}.json`);
const FILES = { SETTINGS_FILE: tmp("settings"), ACCESS_FILE: tmp("access"), DIRECTORY_FILE: tmp("directory"), DIRECTORY_SNAPSHOT_FILE: tmp("snapshot"), INDUSTRY_FILE: tmp("industry"), PLATFORM_FILE: tmp("platform"), INTEGRATIONS_FILE: tmp("integrations") };
const SUB = "11111111-2222-4333-8444-555555555555";
const RG = "rg-comms";
const ACS_ID = `/subscriptions/${SUB}/resourceGroups/${RG}/providers/Microsoft.Communication/communicationServices/acs-test`;
const HOST = "acs-test.unitedstates.communication.azure.com";
const IMMUTABLE = "00000000-1111-4222-8333-444444444444";
const SERVICE = `/subscriptions/${SUB}/resourceGroups/${RG}/providers/Microsoft.Communication/emailServices/mail-test`;
const MANAGED = `${SERVICE}/domains/AzureManagedDomain`;
const CUSTOM = `${SERVICE}/domains/contoso.com`;
const PENDING = `${SERVICE}/domains/pending.contoso.com`;
const STORAGE = `/subscriptions/${SUB}/resourceGroups/${RG}/providers/Microsoft.Storage/storageAccounts/stevents`;
const TOPIC = `/subscriptions/${SUB}/resourceGroups/${RG}/providers/Microsoft.EventGrid/systemTopics/acs-test-events`;
const QUEUES = "https://stevents.queue.core.windows.net";
const CHANNEL = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const APP = { oid: "99999999-8888-4777-8666-555555555555", appid: "12121212-3434-4545-8656-787878787878", tid: "abababab-cdcd-4efe-8f0f-121212121212" };
const ROLE = { sender: "c6a89b2d-59bc-44d0-9896-0f6e12d7b80a", processor: "8a0f0c08-91a1-4084-bc3d-661d67233fed" };
for (const key of ["PUBLIC_HOSTNAME", "CONTAINER_APP_NAME", "ACS_RESOURCE_ID", "WHATSAPP_EVENTS_QUEUE", "EMAIL_EVENTS_QUEUE", "WHATSAPP_PROVIDER", "WHATSAPP_TEMPLATE", "M365_MAILBOX", "INFOBIP_BASE_URL", "INFOBIP_API_KEY", "INFOBIP_SMS_SENDER", "INFOBIP_WHATSAPP_SENDER", "SMS_COUNTRIES"]) delete process.env[key];
Object.assign(process.env, FILES, {
  ACS_ENDPOINT: `https://${HOST}`,
  ACS_IMMUTABLE_ID: IMMUTABLE,
  ACS_CALLER_ID: "+18885551234",
  SMS_FROM: "+18885551234",
  WHATSAPP_NUMBER: "+18885551234",
  WHATSAPP_CHANNEL_ID: CHANNEL,
  EMAIL_SENDER: "DoNotReply@managed.azurecomm.net",
  INCOMING_CALLS_QUEUE: `${QUEUES}/incoming-calls`,
  SMS_EVENTS_QUEUE: `${QUEUES}/sms-events`,
  VOICELIVE_ENDPOINT: "https://ai-test.cognitiveservices.azure.com/",
  EMBEDDING_ENDPOINT: "https://ai.example.invalid",
  SEARCH_ENDPOINT: "https://search.example.invalid",
  CHAT_DEPLOYMENT: "",
});
process.on("exit", () => {
  for (const f of Object.values(FILES)) fs.rmSync(f, { force: true });
});

const { config, communications } = await import("../server/config.js");
const { settings } = await import("../server/settings.js");
const { access, readRuleFor, ruleFor } = await import("../server/access.js");
const setup = await import("../server/acs-setup.js");
const routes = await import("../server/routes/communications.js");
const { afterDeliveryReport } = await import("../server/mailer.js");
await settings.load();

// ---- a fake Azure: Resource Manager, Resource Graph, the resource's data plane and the queues ----
const lower = (s) => String(s ?? "").toLowerCase();
const domain = (id, { managed = false, verified = true, location = "unitedstates" } = {}) => ({
  id,
  name: id.split("/").at(-1),
  properties: {
    domainManagement: managed ? "AzureManaged" : "CustomerManaged",
    fromSenderDomain: managed ? "managed.azurecomm.net" : id.split("/").at(-1),
    dataLocation: location,
    provisioningState: "Succeeded",
    verificationRecords: managed ? {} : { Domain: { type: "TXT", name: "@", value: "ms-domain-verification=abc", ttl: 3600 }, SPF: { type: "TXT", name: "@", value: "v=spf1 include:spf.protection.outlook.com -all", ttl: 3600 } },
    verificationStates: Object.fromEntries(["Domain", "SPF", "DKIM", "DKIM2", "DMARC"].map((k) => [k, { status: verified ? "Verified" : "NotStarted" }])),
  },
});
const azure = {
  resource: { id: ACS_ID, name: "acs-test", properties: { hostName: HOST, immutableResourceId: IMMUTABLE, dataLocation: "United States", linkedDomains: [MANAGED], provisioningState: "Succeeded" } },
  domains: { [lower(MANAGED)]: domain(MANAGED, { managed: true }), [lower(CUSTOM)]: domain(CUSTOM), [lower(PENDING)]: domain(PENDING, { verified: false }) },
  senders: { [lower(MANAGED)]: [{ name: "donotreply", properties: { username: "DoNotReply", displayName: "Test Hotel" } }] },
  topic: { id: TOPIC, name: "acs-test-events", identity: { type: "SystemAssigned", principalId: "77777777-6666-4555-8444-333333333333" }, properties: { source: ACS_ID, topicType: "Microsoft.Communication.CommunicationServices", provisioningState: "Succeeded" } },
  subscriptions: [{ id: `${TOPIC}/eventSubscriptions/incoming-calls`, name: "incoming-calls", properties: { deliveryWithResourceIdentity: { identity: { type: "SystemAssigned" }, destination: { endpointType: "StorageQueue", properties: { resourceId: STORAGE, queueName: "incoming-calls" } } }, filter: { includedEventTypes: ["Microsoft.Communication.IncomingCall"] }, provisioningState: "Succeeded" } }],
  queues: new Set(["incoming-calls"]),
  assignments: [
    { principalId: "77777777-6666-4555-8444-333333333333", role: ROLE.sender, scope: STORAGE },
    { principalId: APP.oid, role: ROLE.processor, scope: `${STORAGE}/queueServices/default/queues/incoming-calls` },
  ],
  numbers: [
    { phoneNumber: "+18885551234", countryCode: "US", phoneNumberType: "tollFree", capabilities: { calling: "inbound+outbound", sms: "inbound+outbound" }, assignmentType: "application" },
    { phoneNumber: "+18885550000", countryCode: "US", phoneNumberType: "geographic", capabilities: { calling: "inbound", sms: "none" }, assignmentType: "application" },
  ],
  templates: [
    { name: "stay_update", language: "en_US", status: "approved", kind: "whatsApp", content: [{ type: "BODY", text: "An update on your stay: {{1}}" }] },
    { name: "promo", language: "en", status: "approved", kind: "whatsApp", content: [{ type: "HEADER", format: "IMAGE" }, { type: "BODY", text: "Hi {{1}}, {{2}}" }] },
    { name: "waiting", language: "en", status: "pending", kind: "whatsApp", content: [{ type: "BODY", text: "Soon: {{1}}" }] },
  ],
  // Scopes where the identity may only read (Azure's permissions there, and a 403 for any change).
  readOnly: new Set(),
  log: [],
};
const PERMISSION_ALL = [{ actions: ["*"], notActions: ["Microsoft.Authorization/*/Delete", "Microsoft.Authorization/elevateAccess/Action"] }];
const PERMISSION_READ = [{ actions: ["*/read"], notActions: [] }];
const readOnlyAt = (scope) => [...azure.readOnly].some((s) => lower(scope).startsWith(lower(s)));
const json = (status, data, headers = {}) => new Response(data === undefined ? null : JSON.stringify(data), { status, headers: { "content-type": "application/json", ...headers } });
const denied = () => json(403, { error: { code: "AuthorizationFailed", message: "The client does not have authorization to perform this action" } });
const notFound = (what) => json(404, { error: { code: "ResourceNotFound", message: `${what} was not found` } });

function graph(query) {
  const rows = [];
  if (query.includes("microsoft.communication/communicationservices")) rows.push({ id: ACS_ID, name: "acs-test", subscriptionId: SUB, subscriptionName: "Contoso", resourceGroup: RG, hostName: HOST, dataLocation: "United States", immutableResourceId: IMMUTABLE });
  if (query.includes("microsoft.communication/emailservices'")) {
    rows.push({ id: SERVICE, name: "mail-test", type: "microsoft.communication/emailservices", subscriptionId: SUB, resourceGroup: RG, dataLocation: "United States" });
    for (const d of Object.values(azure.domains)) rows.push({ id: d.id, name: d.name, type: "microsoft.communication/emailservices/domains", subscriptionId: SUB, resourceGroup: RG, dataLocation: d.properties.dataLocation });
  }
  if (query.includes("microsoft.eventgrid/systemtopics") && azure.topic) rows.push({ id: azure.topic.id });
  if (query.includes("microsoft.storage/storageaccounts")) rows.push({ id: STORAGE, name: "stevents", resourceGroup: RG, queueEndpoint: `${QUEUES}/` });
  return json(200, { count: rows.length, data: rows });
}

function arm(method, p, body) {
  const at = lower(p);
  if (p === "/providers/Microsoft.ResourceGraph/resources") return graph(body.query);
  if (at.endsWith("/providers/microsoft.authorization/permissions")) return json(200, { value: readOnlyAt(p.slice(0, -"/providers/Microsoft.Authorization/permissions".length)) ? PERMISSION_READ : PERMISSION_ALL });
  if (method !== "GET" && readOnlyAt(p)) return denied();
  if (at.endsWith("/providers/microsoft.authorization/roleassignments")) return json(200, { value: azure.assignments.map((a) => ({ properties: { principalId: a.principalId, roleDefinitionId: `/subscriptions/${SUB}/providers/Microsoft.Authorization/roleDefinitions/${a.role}`, scope: a.scope } })) });
  const assignment = /^(.*)\/providers\/microsoft\.authorization\/roleassignments\/[^/]+$/.exec(at);
  if (assignment && method === "PUT") {
    azure.assignments.push({ principalId: body.properties.principalId, role: body.properties.roleDefinitionId.split("/").at(-1), scope: p.split("/providers/Microsoft.Authorization/")[0] });
    return json(201, body);
  }
  if (at === lower(ACS_ID)) {
    if (method === "PATCH") azure.resource.properties.linkedDomains = body.properties.linkedDomains;
    return json(200, azure.resource);
  }
  const d = /^(.*\/domains\/[^/]+?)(\/sendernames.*|\/senderusernames(?:\/([^/]+))?|\/initiateverification)?$/.exec(at);
  if (at.startsWith(lower(SERVICE)) && d) {
    const id = d[1];
    if (d[2]?.startsWith("/senderusernames")) {
      if (method === "PUT") (azure.senders[id] ??= []).push({ name: d[3], properties: body.properties });
      return json(200, { value: azure.senders[id] ?? [] });
    }
    if (d[2] === "/initiateverification") return json(202, undefined);
    if (method === "PUT") {
      azure.domains[id] = domain(p, { managed: body.properties.domainManagement === "AzureManaged", verified: false });
      return json(201, azure.domains[id]);
    }
    return azure.domains[id] ? json(200, azure.domains[id]) : notFound(id);
  }
  if (at === lower(TOPIC)) {
    if (method === "PUT" || method === "PATCH") azure.topic = { id: TOPIC, name: "acs-test-events", identity: { type: "SystemAssigned", principalId: "77777777-6666-4555-8444-333333333333" }, properties: { source: ACS_ID, provisioningState: "Succeeded" } };
    return azure.topic ? json(200, azure.topic) : notFound("the topic");
  }
  if (at === lower(`${TOPIC}/eventSubscriptions`)) return azure.topic ? json(200, { value: azure.subscriptions }) : notFound("the topic");
  const sub = /\/eventsubscriptions\/([^/]+)$/.exec(at);
  if (at.startsWith(lower(TOPIC)) && sub && method === "PUT") {
    azure.subscriptions.push({ id: p, name: sub[1], properties: { ...body.properties, provisioningState: "Creating" } });
    return json(201, body);
  }
  const queue = /\/queueservices\/default\/queues\/([^/]+)$/.exec(at);
  if (at.startsWith(lower(STORAGE)) && queue) {
    if (method === "PUT") azure.queues.add(queue[1]);
    return azure.queues.has(queue[1]) ? json(200, { name: queue[1] }) : notFound(queue[1]);
  }
  return notFound(`${method} ${p}`);
}

setup.probe.token = async () => `e30.${Buffer.from(JSON.stringify({ ...APP, idtyp: "app" })).toString("base64url")}.sig`;
setup.probe.fetch = async (url, init = {}) => {
  const method = init.method ?? "GET";
  const body = init.body ? JSON.parse(init.body) : undefined;
  const u = new URL(url);
  azure.log.push({ method, host: u.host, path: u.pathname, body });
  if (u.host === "management.azure.com") return arm(method, u.pathname, body);
  if (u.host === HOST) {
    if (u.pathname === "/phoneNumbers") return json(200, { phoneNumbers: azure.numbers });
    const templates = /^\/messages\/channels\/([^/]+)\/templates$/.exec(u.pathname);
    if (templates) return templates[1] === CHANNEL ? json(200, { value: azure.templates }) : json(404, { error: { code: "ChannelNotFound", message: "Channel Entry does not exist" } });
  }
  if (u.host === "stevents.queue.core.windows.net") {
    const name = u.pathname.split("/")[1];
    return azure.queues.has(name) ? new Response("<QueueMessagesList />", { status: 200 }) : new Response("", { status: 404, headers: { "x-ms-error-code": "QueueNotFound" } });
  }
  return json(404, { error: { code: "NotFound", message: `no fake for ${url}` } });
};

// The routes as the app registers them, called the way Express calls them; the audit trail is recorded, not written.
const audited = [];
access.audit = (who, entry) => audited.push(entry.action);
const handlers = new Map();
const errorRoute = (handler) => async (req, res) => {
  try {
    res.json(await handler(req));
  } catch (error) {
    if (!error.status) throw error;
    res.status(error.status).json({ error: error.message });
  }
};
routes.default({ get: (p, h) => handlers.set(`GET ${p}`, h), post: (p, h) => handlers.set(`POST ${p}`, h) }, { errorRoute, adminRoute: (handler) => errorRoute((req) => handler(req, req.identity)), broadcast: () => {} });
async function call(method, pathname, body = undefined, query = {}) {
  const res = { statusCode: 200, body: undefined, set: () => res, status: (code) => ((res.statusCode = code), res), json: (value) => ((res.body = value), res) };
  await handlers.get(`${method} ${pathname}`)({ body, query, identity: { kind: "presenter", name: "Test Admin" } }, res);
  return res;
}
const view = async () => (await call("GET", "/api/communications/setup", undefined, { fresh: "1" })).body;
const checks = (v) => Object.fromEntries(v.checklist.map((i) => [i.key, i.state]));

test("Azure's wildcards and NotActions decide what the identity may do", () => {
  // Changing anything in Azure is the Global Administrator's alone; reading the setup needs Admin's integrations permission.
  for (const path of ["/api/communications/resource/connect", "/api/communications/numbers/use", "/api/communications/email/sender", "/api/communications/events/create"]) assert.equal(ruleFor("POST", path).permission, "*", path);
  for (const path of ["/api/communications/setup", "/api/communications/resources", "/api/communications/events"]) assert.equal(readRuleFor(path).permission, "integrations.manage", path);
  const contributor = [{ actions: ["*"], notActions: ["Microsoft.Authorization/*/Delete", "Microsoft.Authorization/*/Write", "Microsoft.Authorization/elevateAccess/Action"] }];
  assert.equal(setup.allows(contributor, "Microsoft.EventGrid/systemTopics/write"), true);
  assert.equal(setup.allows(contributor, "Microsoft.Authorization/roleAssignments/write"), false);
  assert.equal(setup.allows(PERMISSION_READ, "Microsoft.Communication/emailServices/domains/read"), true);
  assert.equal(setup.allows(PERMISSION_READ, "Microsoft.Communication/emailServices/domains/senderUsernames/write"), false);
  assert.equal(setup.allows([...PERMISSION_READ, { actions: ["Microsoft.Communication/emailServices/*"], notActions: [] }], "Microsoft.Communication/emailServices/domains/senderUsernames/write"), true);
  assert.deepEqual(setup.parseResourceId(`https://portal.azure.com/#@contoso.onmicrosoft.com/resource${ACS_ID}/overview`), { id: ACS_ID, subscriptionId: SUB, resourceGroup: RG, name: "acs-test" });
  assert.equal(setup.parseResourceId("/subscriptions/x/resourceGroups/rg"), null);
});

test("the checklist reads every step live: the resource found by its endpoint, its numbers, routes, WhatsApp and email", async () => {
  const v = await view();
  assert.equal(v.resource.id, ACS_ID);
  assert.equal(v.resource.source, "endpoint", "no resource ID is set: the app found it by its endpoint");
  assert.deepEqual([v.identity.principalId, v.identity.clientId, v.identity.principalType], [APP.oid, APP.appid, "ServicePrincipal"]);
  assert.deepEqual(checks(v), { resource: "ok", access: "ok", number: "ok", calls: "ok", sms: "warn", whatsapp: "warn", domain: "ok", sender: "ok" });
  assert.match(v.checklist.find((i) => i.key === "sms").detail, /No Event Grid subscription delivers these events to stevents\/sms-events/);
  assert.deepEqual(v.numbers.map((n) => [n.number, n.dialCode, n.uses]), [["+18885551234", "+1", ["calls", "sms", "whatsapp"]], ["+18885550000", "+1", []]]);
  // WhatsApp: only an approved template whose body takes the update alone carries it.
  assert.deepEqual(v.whatsapp.templates.templates.map((t) => [t.value, t.fits]), [["stay_update:en_US", true], ["promo:en", false], ["waiting:en", false]]);
  assert.match(v.whatsapp.templates.templates[1].reason, /takes 2 values/);
  // Email: the linked domain with its sender, a verified domain to link, and one still waiting for its DNS records.
  assert.deepEqual(v.email.linked.map((d) => [d.name, d.managed, d.verified, d.senders.map((s) => s.address)]), [["AzureManagedDomain", true, true, ["DoNotReply@managed.azurecomm.net"]]]);
  assert.deepEqual(v.email.available.map((d) => [d.name, d.verified, d.records.map((r) => r.kind)]), [["contoso.com", true, ["Domain", "SPF"]], ["pending.contoso.com", false, ["Domain", "SPF"]]]);
  // Incoming events: the calls' route is in place; the rest is planned, with the commands for an administrator.
  assert.deepEqual(v.events.routes.map((r) => [r.key, r.state, r.read?.state ?? null]), [["calls", "ok", "ok"], ["sms", "missing", "missing"], ["whatsapp", "unset", null], ["email", "unset", null]]);
  assert.deepEqual(v.events.needs.map((n) => [n.key, n.queue, n.createQueue, n.subscribe]), [["sms", "sms-events", true, true], ["whatsapp", "whatsapp-events", true, true], ["email", "email-events", true, true]]);
  assert.match(v.events.commands, /az rest --method put --url 'https:\/\/management\.azure\.com\/subscriptions\/.*\/storageAccounts\/stevents\/queueServices\/default\/queues\/sms-events\?api-version=2024-01-01'/);
  assert.match(v.events.commands, /az role assignment create --assignee-object-id "\$topic" --assignee-principal-type ServicePrincipal --role 'Storage Queue Data Message Sender'/);
  assert.match(v.events.commands, /eventSubscriptions\/whatsapp-events\?api-version=2025-02-15' --body '\{"properties":\{"deliveryWithResourceIdentity"/);
  assert.doesNotMatch(v.events.commands, /system-topic create/, "the topic is there");
  // The roles the identity needs, as copyable commands for its own principal.
  assert.equal(v.roles.find((r) => r.key === "acs").command, `az role assignment create --assignee-object-id ${APP.oid} --assignee-principal-type ServicePrincipal --role 'Contributor' --scope '${ACS_ID}'`);
});

test("connecting reads the resource from Azure: its endpoint and immutable ID are Azure's, never what is typed", async () => {
  let r = await call("POST", "/api/communications/resource/inspect", { resourceId: `https://portal.azure.com/#@contoso/resource${ACS_ID}/overview` });
  assert.deepEqual([r.statusCode, r.body.resource.endpoint, r.body.resource.immutableId, r.body.access.ok, r.body.access.numbers, r.body.current], [200, `https://${HOST}`, IMMUTABLE, true, 2, true]);
  r = await call("POST", "/api/communications/resource/connect", { resourceId: ACS_ID, endpoint: "https://elsewhere.communication.azure.com", immutableId: "12345678-1111-4222-8333-444444444444" });
  assert.equal(r.statusCode, 200);
  assert.deepEqual([config.acs.resourceId, config.acs.endpoint, config.acs.immutableId], [ACS_ID, `https://${HOST}`, IMMUTABLE]);
  assert.ok(audited.includes("Connected Communication Services acs-test"));
  assert.equal((await view()).resource.source, "saved");
  assert.equal((await call("POST", "/api/communications/resource/connect", { resourceId: "acs-test" })).statusCode, 400);
  r = await call("POST", "/api/communications/resource/connect", { resourceId: ACS_ID.replace("acs-test", "acs-gone") });
  assert.equal(r.statusCode, 409);
  assert.match(r.body.error, /acs-gone: no Communication Services resource has this ID, or the app's identity can't see it/);
});

test("phone numbers are chosen from the resource's own, for what each can do", async () => {
  let r = await call("POST", "/api/communications/numbers/use", { number: "+18885550000", use: "calls" });
  assert.deepEqual([r.statusCode, r.body.error], [409, "+18885550000 can't place calls (takes calls only)"]);
  assert.equal((await call("POST", "/api/communications/numbers/use", { number: "+19995550000", use: "calls" })).statusCode, 409, "not the resource's");
  await settings.save("comms.sms", { countries: [] });
  r = await call("POST", "/api/communications/numbers/use", { number: "+1 888 555 1234", use: "sms" });
  assert.equal(r.statusCode, 200);
  assert.deepEqual([config.sms.from, config.sms.countries], ["+18885551234", ["+1"]], "an ACS number texts its own country");
  await settings.reset("comms.sms");
});

test("email: through Azure when the identity may, the exact command when it may not, and verified domains only", async () => {
  // Linking: only a verified domain with the resource's data location.
  let r = await call("POST", "/api/communications/email/link", { domainId: PENDING });
  assert.deepEqual([r.statusCode, r.body.error], [409, "pending.contoso.com is not verified yet: add its DNS records and verify it first"]);
  azure.readOnly.add(ACS_ID);
  setup.forgetPermissions();
  r = await call("POST", "/api/communications/email/link", { domainId: CUSTOM });
  assert.equal(r.body.blocked, true);
  assert.equal(r.body.command, `az rest --method patch --url 'https://management.azure.com${ACS_ID}?api-version=2025-09-01' --body '{"properties":{"linkedDomains":["${MANAGED}","${CUSTOM}"]}}'`);
  assert.ok(!azure.log.some((x) => x.method === "PATCH"), "Azure said it may not: nothing was tried");
  assert.deepEqual(azure.resource.properties.linkedDomains, [MANAGED]);
  azure.readOnly.delete(ACS_ID);
  setup.forgetPermissions();
  r = await call("POST", "/api/communications/email/link", { domainId: CUSTOM });
  assert.equal(r.body.ok, true);
  assert.deepEqual(azure.resource.properties.linkedDomains, [MANAGED, CUSTOM]);
  // A sender address: the command quotes the display name for the shell; allowed, it is added and used.
  azure.readOnly.add(SERVICE);
  setup.forgetPermissions();
  r = await call("POST", "/api/communications/email/sender", { domainId: CUSTOM, username: "concierge", displayName: "Al Thuraya's Concierge" });
  assert.equal(r.body.blocked, true);
  assert.match(r.body.command, /--sender-username 'concierge' --username 'concierge' --display-name 'Al Thuraya'\\''s Concierge'$/);
  azure.readOnly.delete(SERVICE);
  setup.forgetPermissions();
  r = await call("POST", "/api/communications/email/sender", { domainId: CUSTOM, username: "concierge", displayName: "Al Thuraya Concierge", use: true });
  assert.deepEqual([r.body.ok, r.body.address, config.email.sender], [true, "concierge@contoso.com", "concierge@contoso.com"]);
  assert.equal((await call("POST", "/api/communications/email/sender", { domainId: PENDING, username: "x", displayName: "X" })).statusCode, 400, "a domain that is not linked");
  // Verifying a custom domain's DNS record.
  r = await call("POST", "/api/communications/email/verify", { domainId: PENDING, type: "Domain" });
  assert.equal(r.body.ok, true);
  assert.deepEqual(azure.log.at(-1), { method: "POST", host: "management.azure.com", path: `${PENDING}/initiateVerification`, body: { verificationType: "Domain" } });
  assert.equal((await call("POST", "/api/communications/email/verify", { domainId: PENDING, type: "MX" })).statusCode, 400);
  assert.equal(checks(await view()).sender, "ok");
  await settings.reset("comms.email");
});

test("incoming events: what is missing is created in order and the new queues are kept; refused, the commands are given", async () => {
  // Refused on the storage account: nothing changes, and the steps say so with the commands.
  azure.readOnly.add(STORAGE);
  let r = await call("POST", "/api/communications/events/create", {});
  assert.equal(r.statusCode, 200);
  assert.equal(r.body.ok, false);
  assert.deepEqual(r.body.steps.map((s) => s.status), ["blocked", "blocked", "blocked"]);
  assert.match(r.body.commands, /queues\/whatsapp-events/);
  assert.equal(communications.events.get().whatsappQueue, "");
  azure.readOnly.delete(STORAGE);
  setup.forgetPermissions();
  azure.log.length = 0;
  r = await call("POST", "/api/communications/events/create", {});
  assert.equal(r.body.ok, true, JSON.stringify(r.body.steps));
  const changes = azure.log.filter((x) => x.method !== "GET" && x.method !== "POST").map((x) => `${x.method} ${x.path.split("/").slice(-2).join("/")}`);
  assert.deepEqual(changes, [
    "PUT queues/sms-events",
    "PUT queues/whatsapp-events",
    "PUT queues/email-events",
    `PUT roleAssignments/${changes[3].split("/").at(-1)}`,
    `PUT roleAssignments/${changes[4].split("/").at(-1)}`,
    "PUT eventSubscriptions/sms-events",
    "PUT eventSubscriptions/whatsapp-events",
    "PUT eventSubscriptions/email-events",
  ]);
  const created = azure.subscriptions.find((s) => s.name === "email-events").properties;
  assert.deepEqual(created.filter.includedEventTypes, ["Microsoft.Communication.EmailDeliveryReportReceived"]);
  assert.deepEqual(created.deliveryWithResourceIdentity.destination.properties, { resourceId: STORAGE, queueName: "email-events", queueMessageTimeToLiveInSeconds: 86400 });
  assert.deepEqual(azure.assignments.slice(-2).map((a) => [a.principalId, a.role]), [["77777777-6666-4555-8444-333333333333", ROLE.sender], [APP.oid, ROLE.processor]]);
  const events = communications.events.get();
  assert.deepEqual([events.smsQueue, events.whatsappQueue, events.emailQueue], [`${QUEUES}/sms-events`, `${QUEUES}/whatsapp-events`, `${QUEUES}/email-events`]);
  assert.equal(config.whatsapp.eventsQueue, "", "only the hosted app reads the queues");
  assert.ok(audited.includes("Created the incoming events' routes in Azure"));
  const v = await view();
  assert.deepEqual(v.events.routes.map((x) => x.state), ["ok", "creating", "creating", "creating"]);
  assert.equal(v.events.commands, "");
  await settings.reset("comms.events");
});

test("WhatsApp: a channel ID that is not the resource's says so; a bounced email is shown as not delivered", async () => {
  await settings.save("comms.whatsapp", { channelId: "bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee" });
  const v = await view();
  assert.equal(v.whatsapp.templates.state, "no-channel");
  assert.deepEqual([checks(v).whatsapp, v.checklist.find((i) => i.key === "whatsapp").fix], ["bad", "comms-whatsapp"]);
  await settings.reset("comms.whatsapp");
  const sent = { id: "M-1", status: "sent", transport: "acs", messageId: "op-1" };
  const bounced = afterDeliveryReport(sent, { messageId: "op-1", status: "Bounced", deliveryStatusDetails: { statusMessage: "550 5.1.1 mailbox unavailable" } });
  assert.deepEqual([bounced.status, bounced.reason, bounced.delivery.status], ["failed", "Not delivered: the recipient's mail server refused it (bounced) (550 5.1.1 mailbox unavailable)", "Bounced"]);
  const delivered = afterDeliveryReport(sent, { messageId: "op-1", status: "Delivered" });
  assert.deepEqual([delivered.status, delivered.delivery.status], ["sent", "Delivered"]);
});
