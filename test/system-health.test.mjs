// Monitoring & alerts (server/system-health.js, server/cloud-health.js): a service opens an incident only after failed
// checks in a row and recovers after good ones, the alert rules tell their people on their channels (Global
// Administrators from Access management, Entra ID people and groups, addresses and numbers), reminders stop once someone
// acknowledges, quiet hours hold warnings but never interruptions, and the incident log is a data file. The Azure
// resources watched are the deployment's own, found from its own settings: never the demo's. Every channel and Azure are
// stubs, and every file is a temporary one.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = (name) => path.join(os.tmpdir(), `system-health-${process.pid}-${name}.json`);
const FILES = { SETTINGS_FILE: tmp("settings"), ACCESS_FILE: tmp("access"), DIRECTORY_FILE: tmp("directory"), DIRECTORY_SNAPSHOT_FILE: tmp("snapshot"), HUMAN_LOOP_FILE: tmp("human-loop"), SYSTEM_HEALTH_FILE: tmp("health") };
const SUB = "11111111-2222-4333-8444-555555555555";
const CLIENT_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const PRINCIPAL_ID = "99999999-8888-4777-8666-555555555555";
for (const key of ["PUBLIC_HOSTNAME", "ESTATE_MONITOR", "CHAT_ENDPOINT", "DOCINTEL_ENDPOINT", "SQL_SERVER", "SQL_DATABASE", "VOICELIVE_RESOURCE_ID", "AZURE_SUBSCRIPTION_ID", "AZURE_RESOURCE_GROUP", "D365_READ_URL"]) delete process.env[key];
Object.assign(process.env, FILES, {
  ACS_ENDPOINT: "https://acs-contoso.europe.communication.azure.com",
  VOICELIVE_ENDPOINT: "https://ai-contoso.cognitiveservices.azure.com",
  EMBEDDING_ENDPOINT: "https://ai-contoso.cognitiveservices.azure.com",
  SEARCH_ENDPOINT: "https://srch-contoso.search.windows.net",
  CHAT_DEPLOYMENT: "",
  CONTAINER_APP_NAME: "ca-contoso-ops",
  AZURE_CLIENT_ID: CLIENT_ID,
  SYSTEM_HEALTH_ALERTS: "on",
});
process.on("exit", () => {
  for (const f of Object.values(FILES)) fs.rmSync(f, { force: true });
});

const id = (n) => `dddddddd-0000-4000-8000-${String(n).padStart(12, "0")}`;
const gid = (n) => `eeeeeeee-0000-4000-8000-${String(n).padStart(12, "0")}`;
const user = (n, name, upn, extra = {}) => ({ id: id(n), displayName: name, userPrincipalName: upn, mail: upn, jobTitle: null, department: null, accountEnabled: true, userType: "Member", ...extra });
fs.writeFileSync(
  FILES.DIRECTORY_SNAPSHOT_FILE,
  JSON.stringify({
    version: 1,
    source: "snapshot",
    syncedAt: "2026-11-01T00:00:00.000Z",
    users: [user(1, "Aisha Al-Thani", "aisha@contoso.test", { jobTitle: "CIO" }), user(2, "Hamad Saleh", "hamad@contoso.test", { department: "Network Operations" }), user(3, "Mariam Noor", "mariam@contoso.test", { department: "Network Operations" })],
    groups: [
      { id: gid(1), displayName: "NOC Duty Managers", description: "On call", mail: "noc@contoso.test", securityEnabled: true, kind: "Security", memberIds: [id(2), id(3)], otherMembers: 0 },
      { id: gid(2), displayName: "Platform Admins", description: null, mail: null, securityEnabled: true, kind: "Security", memberIds: [id(3)], otherMembers: 0 },
    ],
  }),
);

const { settings } = await import("../server/settings.js");
const { access, readRuleFor, ruleFor } = await import("../server/access.js");
const { directory } = await import("../server/directory.js");
const { people } = await import("../server/entra-people.js");
const { mailer } = await import("../server/mailer.js");
const { sms } = await import("../server/sms.js");
const { whatsapp } = await import("../server/whatsapp.js");
const { teams } = await import("../server/teams.js");
const { telemetry, classify } = await import("../server/telemetry.js");
const { monitoringChecks } = await import("../server/monitoring-settings.js");
const { systemHealth, CHECKS, quiet, covers } = await import("../server/system-health.js");
const { cloudHealth, azureApi, RESOURCE_KEYS, assign, anchorQuery } = await import("../server/cloud-health.js");
const { governanceView } = await import("../server/governance.js");
const { estate } = await import("../server/estate.js");
const routes = await import("../server/routes/system-health.js");
await directory.load();

// Access management's Global Administrators: a person and a group; an expired assignment, or one that starts later, counts
// for nothing.
access.view = () => ({
  assignments: [
    { roleId: "global-admin", principalType: "user", principalId: id(1), principalName: "Aisha Al-Thani", principalUpn: "aisha@contoso.test", status: "active", active: true },
    { roleId: "global-admin", principalType: "group", principalId: gid(2), principalName: "Platform Admins", status: "active", active: true },
    { roleId: "global-admin", principalType: "user", principalId: id(2), principalName: "Hamad Saleh", principalUpn: "hamad@contoso.test", status: "expired", active: false },
    { roleId: "global-admin", principalType: "user", principalId: id(3), principalName: "Omar Haddad", principalUpn: "omar@contoso.test", status: "scheduled", active: false },
  ],
});
const audits = [];
access.audit = (who, entry) => audits.push({ who: who?.name, ...entry });
people.token = async () => {
  throw new Error("no Microsoft Graph in the tests");
};

// The channels, recorded: nothing leaves the test.
const sent = { email: [], teams: [], sms: [], whatsapp: [] };
const clear = () => Object.values(sent).forEach((list) => list.splice(0));
Object.defineProperty(mailer, "ready", { get: () => true, configurable: true });
mailer.send = async (spec) => (sent.email.push(spec), { id: `M-${sent.email.length}`, status: "sent", deliveredTo: spec.to.realEmail });
Object.defineProperty(teams, "enabled", { get: () => true, configurable: true });
teams.teamsPeople = () => [{ id: id(3), upn: "mariam@contoso.test", name: "Mariam Noor" }];
teams.cardContext = () => ({ product: "Contoso AI Workforce", organisation: "Contoso", brand: "Contoso", logo: null, photo: () => null, url: (p) => p });
teams.sendCardTo = async (person, content, summary) => (sent.teams.push({ person, content, summary }), person.id === id(3) ? { ok: true, copy: { activityId: `act-${sent.teams.length}` } } : { ok: false, reason: `${person.name} has not added the app in Teams yet` });
sms.send = async (spec) => (sent.sms.push(spec), { id: `S-${sent.sms.length}`, status: "sent" });
whatsapp.send = async (spec) => (sent.whatsapp.push(spec), { id: `W-${sent.whatsapp.length}`, status: "held", reason: "outside WhatsApp's 24-hour window" });

// The routes as the app registers them, called the way Express calls them.
const handlers = new Map();
const broadcasts = [];
const errorRoute = (handler) => async (req, res) => {
  try {
    res.json(await handler(req));
  } catch (error) {
    if (!error.status) throw error;
    res.status(error.status).json({ error: error.message });
  }
};
routes.default({ get: (p, h) => handlers.set(`GET ${p}`, h), post: (p, h) => handlers.set(`POST ${p}`, h) }, { errorRoute, adminRoute: (handler) => errorRoute((req) => handler(req, req.identity)), broadcast: (m) => broadcasts.push(m) });
async function call(method, route, { body, query = {}, params = {} } = {}) {
  const res = { statusCode: 200, body: undefined, set: () => res, status: (code) => ((res.statusCode = code), res), json: (value) => ((res.body = value), res) };
  await handlers.get(`${method} ${route}`)({ body, query, params, identity: { kind: "signed-in", name: "Test Admin" } }, res);
  return res;
}
await systemHealth.load();

// 08:00 in Doha (the organisation's time zone): the minutes after it.
const T0 = Date.parse("2026-11-27T05:00:00.000Z");
const at = (minutes) => T0 + minutes * 60_000;
const down = (detail = "Dynamics 365 Customer Service does not answer") => ({ state: "down", detail });
const slow = (detail = "6 of 10 calls failed in the last 5 minutes") => ({ state: "degraded", detail });
const fine = (detail = "Connected") => ({ state: "ok", detail });
const rule = (fields) => ({ name: "Rule", enabled: true, services: ["all"], severity: "critical", recipients: ["admins"], channels: ["email"], repeatMinutes: 0, recovery: true, quietFrom: "", quietTo: "", dailySummary: false, ...fields });
const DEMO_NAMES = ["acs-concierge-app", "ai-concierge-app", "openai-concierge-app", "srch-concierge-app", "stconciergeapp1", "stconciergeapp2", "id-concierge-app", "acrconciergeapp", "fabconciergeapp", "log-concierge-app", "email-concierge-app", "eeeeeeee-ffff-4aaa-8bbb-cccccccccccc", "Sweden Central", "rg-concierge-app", "acs-sample"];

test("the Live architecture and the Trust center name no demo resource while Azure has not been read", () => {
  const view = JSON.stringify({ governance: governanceView({ get: () => undefined }), topology: estate.topology });
  for (const name of DEMO_NAMES) assert.ok(!view.includes(name), `${name} is not in a customer's deployment`);
  const g = governanceView({ get: () => undefined });
  assert.equal(g.app.identity, `Managed identity ${CLIENT_ID}`);
  assert.equal(g.accessVerifiedAt, null, "no date until Azure has shown the identity's role assignments");
  assert.equal(g.access.find((a) => a.service === "Azure Communication Services").resource, "acs-contoso", "named from the app's own endpoint");
  assert.equal(g.access.find((a) => a.service === "Azure SQL Database").resource, "Not set up");
  assert.equal(estate.topology.nodes.find((n) => n.id === "app").resource, "ca-contoso-ops", "the container app's own name (CONTAINER_APP_NAME)");
});

test("an incident opens after failed checks in a row, alerts the Global Administrators by email, and recovers after good ones", async () => {
  clear();
  assert.deepEqual(await systemHealth.observe({ dynamics: down() }, at(0)), []);
  assert.deepEqual(await systemHealth.observe({ dynamics: down() }, at(1)), [], "two failed checks: nobody is alerted yet");
  const [opened] = await systemHealth.observe({ dynamics: down() }, at(2));
  assert.deepEqual([opened.kind, opened.check, opened.severity], ["open", "dynamics", "critical"]);
  // The default rule: critical interruptions to the Global Administrators (a person, and a group's members) by email.
  assert.deepEqual(sent.email.map((e) => e.to.realEmail).sort(), ["aisha@contoso.test", "mariam@contoso.test"], "the expired assignment counts for nothing");
  assert.match(sent.email[0].subject, /^\[Critical\] Dynamics 365 is interrupted · /);
  assert.equal(sent.email[0].kind, "system-alert");
  assert.ok(sent.email[0].blocks.some((b) => b.type === "facts" && b.rows.some(([k, v]) => k === "Incident" && v === opened.id)));
  const summary = (await call("GET", "/api/system-health/summary")).body;
  assert.deepEqual([summary.state, summary.open, summary.critical, summary.services[0].service], ["down", 1, 1, "Dynamics 365"]);
  assert.ok(broadcasts.some((m) => m.type === "system-health.updated" && m.summary.open === 1), "every console's health dot hears of it");

  clear();
  assert.deepEqual(await systemHealth.observe({ dynamics: fine() }, at(3)), [], "one good check is not a recovery");
  const [recovered] = await systemHealth.observe({ dynamics: fine() }, at(4));
  assert.deepEqual([recovered.kind, recovered.id], ["recovery", opened.id]);
  assert.equal(sent.email.length, 2, "the same people hear it works again");
  assert.match(sent.email[0].subject, /^\[Recovered\] Dynamics 365 is working again/);
  assert.equal(systemHealth.summary().state, "ok");
});

test("a flapping service opens no incident and alerts nobody", async () => {
  clear();
  for (let i = 0; i < 8; i++) assert.deepEqual(await systemHealth.observe({ sql: i % 2 ? fine() : down("Not connected") }, at(10 + i)), []);
  assert.equal(sent.email.length, 0);
  assert.equal(systemHealth.view().incidents.open.length, 0);
});

test("a degraded service is a warning; it becomes critical when it is down long enough, and the critical-only rules hear of it then", async () => {
  await settings.save("monitoring.rules", { rules: [rule({ name: "Data team", services: ["group:data"], severity: "warning", recipients: ["email:data@contoso.test"] }), rule({ name: "Critical only", recipients: ["email:cio@contoso.test"] })] });
  clear();
  for (const m of [20, 21]) await systemHealth.observe({ storage: slow("Saving is slow") }, at(m));
  const [warning] = await systemHealth.observe({ storage: slow("Saving is slow") }, at(22));
  assert.deepEqual([warning.kind, warning.severity], ["open", "warning"]);
  assert.deepEqual(sent.email.map((e) => e.to.realEmail), ["data@contoso.test"]);
  assert.match(sent.email[0].subject, /^\[Warning\] The app's data folder is degraded/);
  clear();
  for (const m of [23, 24]) assert.deepEqual(await systemHealth.observe({ storage: down("The app cannot save its data: EACCES") }, at(m)), []);
  const [escalated] = await systemHealth.observe({ storage: down("The app cannot save its data: EACCES") }, at(25));
  assert.deepEqual([escalated.kind, escalated.severity, escalated.id], ["escalate", "critical", warning.id]);
  assert.deepEqual(sent.email.map((e) => e.to.realEmail).sort(), ["cio@contoso.test", "data@contoso.test"]);
  for (const m of [26, 27]) await systemHealth.observe({ storage: fine("Writable") }, at(m));
  assert.equal(systemHealth.incident(warning.id).status, "recovered");
});

test("reminders repeat until someone acknowledges; quiet hours hold a warning but never an interruption", async () => {
  await settings.save("monitoring.rules", { rules: [rule({ name: "Ops", severity: "warning", recipients: ["email:ops@contoso.test"], repeatMinutes: 30 }), rule({ name: "Night desk", severity: "warning", recipients: ["email:night@contoso.test"], quietFrom: "07:30", quietTo: "09:30" })] });
  clear();
  for (const m of [30, 31, 32]) await systemHealth.observe({ graph: slow() }, at(m));
  const incident = systemHealth.view().incidents.open.find((i) => i.check === "graph");
  assert.deepEqual(sent.email.map((e) => e.to.realEmail), ["ops@contoso.test"], "08:32 in Doha: the night desk keeps quiet for a warning");
  assert.deepEqual(incident.rules, ["Ops"]);
  clear();
  await systemHealth.tick(at(32 + 31));
  assert.equal(sent.email.length, 1);
  assert.match(sent.email[0].subject, /^\[Warning\] Still degraded: Microsoft Graph/);
  const acknowledged = await call("POST", "/api/system-health/incidents/:incidentId/acknowledge", { params: { incidentId: incident.id }, body: { note: "Hamad is on it" } });
  assert.deepEqual([acknowledged.statusCode, acknowledged.body.acknowledged.by, acknowledged.body.acknowledged.note], [200, "Test Admin", "Hamad is on it"]);
  assert.ok(audits.some((a) => a.action === "Acknowledged an incident: Microsoft Graph"));
  clear();
  await systemHealth.tick(at(32 + 95));
  assert.deepEqual(sent.email.map((e) => e.to.realEmail), [], "acknowledged: no reminder, and the night desk's quiet hours are over but the incident is acknowledged");
  // An interruption reaches the night desk at once, quiet hours or not.
  clear();
  for (const m of [40, 41, 42]) await systemHealth.observe({ voicelive: down("The last calls failed") }, at(m));
  assert.deepEqual(sent.email.map((e) => e.to.realEmail).sort(), ["night@contoso.test", "ops@contoso.test"]);
  // A warning held by quiet hours goes out when they end.
  clear();
  for (const m of [43, 44, 45]) await systemHealth.observe({ embeddings: slow() }, at(m));
  assert.deepEqual(sent.email.map((e) => e.to.realEmail), ["ops@contoso.test"]);
  clear();
  await systemHealth.tick(at(95));
  assert.ok(sent.email.some((e) => e.to.realEmail === "night@contoso.test" && /embeddings/i.test(e.subject)), "09:35: the night desk hears of the warning now");
  for (const check of ["graph", "voicelive", "embeddings"]) for (const m of [100, 101]) await systemHealth.observe({ [check]: fine() }, at(m));
  assert.equal(systemHealth.view().incidents.open.length, 0);
});

test("a rule reaches people and groups of Microsoft Entra ID, addresses and mobile numbers on every channel", async () => {
  await settings.save("monitoring.rules", { rules: [rule({ name: "Everyone", recipients: ["admins", `group:${gid(1)}`, "email:ops@contoso.test", "phone:+97433001234", `user:${id(9)}`], channels: ["email", "teams", "sms", "whatsapp"] })] });
  clear();
  for (const m of [110, 111, 112]) await systemHealth.observe({ teams: down("Teams answered HTTP 503") }, at(m));
  // The group's own address gets one email; its members are not emailed one by one.
  assert.deepEqual(sent.email.map((e) => e.to.realEmail).sort(), ["aisha@contoso.test", "mariam@contoso.test", "noc@contoso.test", "ops@contoso.test"]);
  assert.deepEqual(sent.teams.map((t) => t.person.name).sort(), ["Aisha Al-Thani", "Hamad Saleh", "Mariam Noor"]);
  assert.equal(sent.teams[0].content.type, "AdaptiveCard");
  assert.match(sent.teams[0].summary, /^Critical: Microsoft Teams is interrupted$/);
  assert.deepEqual(sent.sms.map((s) => s.to), ["+97433001234"]);
  assert.match(sent.sms[0].text, /Microsoft Teams is interrupted since \d\d:\d\d \(Critical\)/);
  assert.equal(sent.sms[0].author, "system");
  const incident = systemHealth.view().incidents.open.find((i) => i.check === "teams");
  const byChannel = (channel) => incident.alerts.filter((a) => a.channel === channel);
  assert.equal(byChannel("teams").filter((a) => a.ok).length, 1, "only Mariam has the Teams app");
  assert.match(byChannel("teams").find((a) => !a.ok).detail, /has not added the app/);
  assert.deepEqual(byChannel("whatsapp").map((a) => [a.ok, a.detail]), [[false, "outside WhatsApp's 24-hour window"]]);
  assert.ok(incident.alerts.some((a) => a.channel === null && a.to === `user:${id(9)}` && /No longer in Microsoft Entra ID/.test(a.detail)));
  for (const m of [113, 114]) await systemHealth.observe({ teams: fine() }, at(m));
});

test("a test alert through a rule being edited reports each channel; test alerts are few", async () => {
  clear();
  const r = await call("POST", "/api/system-health/test", { body: { rule: { name: "Draft", recipients: ["email:ops@contoso.test", "phone:+97433001234"], channels: ["email", "teams", "sms"] } } });
  assert.equal(r.statusCode, 200);
  assert.deepEqual(r.body.results.map((x) => [x.channel, x.ok]), [["email", true], ["teams", false], ["sms", true]]);
  assert.match(r.body.results.find((x) => x.channel === "teams").detail, /Teams can reach/);
  assert.match(sent.email[0].subject, /^Test alert from /);
  assert.match(sent.sms[0].text, /a test of the alert rule "Draft"\. Nothing is interrupted\./);
  assert.ok(audits.some((a) => a.action === "Sent a test alert (Draft)"));
  assert.equal((await call("POST", "/api/system-health/test", { body: { rule: { name: "Empty", recipients: [], channels: ["email"] } } })).statusCode, 400);
  for (let i = 0; i < 4; i++) await call("POST", "/api/system-health/test", { body: { rule: { name: "Again", recipients: ["email:ops@contoso.test"], channels: ["email"] } } });
  const refused = await call("POST", "/api/system-health/test", { body: { rule: { name: "Again", recipients: ["email:ops@contoso.test"], channels: ["email"] } } });
  assert.equal(refused.statusCode, 429);
});

test("people, groups, addresses and numbers are found for a rule; the health dot is anyone's, the rest the Global Administrator's", async () => {
  const found = (await call("GET", "/api/system-health/recipients", { query: { q: "noc" } })).body;
  assert.deepEqual(found.groups.map((g) => [g.ref, g.name]), [[`group:${gid(1)}`, "NOC Duty Managers"]]);
  const person = (await call("GET", "/api/system-health/recipients", { query: { q: "mariam" } })).body;
  assert.deepEqual(person.people.map((p) => [p.ref, p.name]), [[`user:${id(3)}`, "Mariam Noor"]]);
  assert.equal(person.people[0].teams, true);
  assert.deepEqual((await call("GET", "/api/system-health/recipients", { query: { q: "Ops@Contoso.test" } })).body.typed.map((t) => t.ref), ["email:ops@contoso.test"]);
  assert.deepEqual((await call("GET", "/api/system-health/recipients", { query: { q: "+974 3300 1234" } })).body.typed.map((t) => t.ref), ["phone:+97433001234"]);
  const named = (await call("GET", "/api/system-health/recipients", { query: { refs: `admins,group:${gid(1)},user:${id(9)}` } })).body.recipients;
  assert.deepEqual(named.map((r) => r.name), ["Global Administrators", "NOC Duty Managers", "No longer in the directory"]);
  assert.match(named[0].detail, /^2 people in Access management/);
  assert.equal(readRuleFor("/api/system-health/summary").permission, "role");
  for (const p of ["/api/system-health", "/api/system-health/recipients"]) assert.equal(readRuleFor(p).permission, "*");
  for (const p of ["/api/system-health/check", "/api/system-health/test", "/api/system-health/incidents/SI-ABCDEF/acknowledge"]) assert.equal(ruleFor("POST", p).permission, "*");
  assert.equal((await call("POST", "/api/system-health/incidents/:incidentId/acknowledge", { params: { incidentId: "SI-000000" } })).statusCode, 404);
});

test("the rules are checked when saved: quiet hours, numbers without texts, who and where", async () => {
  const refused = async (id, values, pattern) => {
    const error = await settings.save(id, values).then(() => null, (e) => e);
    assert.ok(error, JSON.stringify(values));
    assert.equal(error.status, 400);
    assert.match(error.message, pattern);
  };
  await refused("monitoring.rules", { rules: [rule({ quietFrom: "22:00" })] }, /quiet hours need a start and an end/);
  await refused("monitoring.rules", { rules: [rule({ recipients: ["phone:+97433001234"], channels: ["email"] })] }, /mobile numbers are reached by SMS or WhatsApp/);
  await refused("monitoring.rules", { rules: [rule({ recipients: ["bob"] })] }, /Who: bob not a person or group of Microsoft Entra ID/);
  await refused("monitoring.rules", { rules: [rule({ name: "Same" }), rule({ name: "same" })] }, /appears twice/);
  await refused("monitoring.checks", { failuresToOpen: 0 }, /at least 1/);
  await refused("monitoring.azure", { resources: ["/subscriptions/x/resourceGroups/rg/providers/Microsoft.Web/sites/a"] }, /a resource ID/);
  // Back to the default: critical interruptions to the Global Administrators by email.
  await settings.reset("monitoring.rules");
  const [only] = settings.get("monitoring.rules").rules;
  assert.deepEqual([only.severity, only.recipients, only.channels], ["critical", ["admins"], ["email"]]);
  assert.ok(covers(only, { check: "sms", group: "communications", severity: "critical" }) && !covers(only, { check: "sms", group: "communications", severity: "warning" }));
  assert.ok(quiet({ quietFrom: "22:00", quietTo: "06:00" }, Date.parse("2026-11-27T00:30:00Z")), "03:30 in Doha is inside overnight quiet hours");
  assert.ok(!quiet({ quietFrom: "22:00", quietTo: "06:00" }, T0));
});

test("each service is judged by its own calls, by Azure, and by a read-only question when it has been idle", async () => {
  const series = (calls, errors) => Array.from({ length: 15 }, (_, i) => (i >= 10 ? { calls, errors } : { calls: 0, errors: 0 }));
  const svc = (calls, errors, extra = {}) => ({ state: errors ? "degraded" : "ok", series: series(calls, errors), p95: 420, lastError: errors ? { at: new Date().toISOString(), message: "HTTP 503" } : null, lastAt: new Date().toISOString(), throttled15m: 0, open: 0, ...extra });
  const asked = [];
  const ctx = (services) => ({ now: Date.now(), s: monitoringChecks.get(), t: { services, process: { cpuOfLimitPct: 95, cpus: 1, memoryPct: 40, rssMb: 400, memoryLimitMb: 1000, loopP99Ms: 30, loopDelayMs: 4 } }, starts: [], probe: async (id) => (asked.push(id), { state: "ok", detail: "Idle: answers" }) });
  assert.equal((await CHECKS.search(ctx({ search: svc(2, 1) }))).state, "degraded", "half its calls failed");
  assert.equal((await CHECKS.search(ctx({ search: svc(10, 1) }))).state, "ok", "one failure in ten is not degraded");
  assert.equal((await CHECKS.search(ctx({ search: svc(2, 2, { state: "down" }) }))).state, "down");
  assert.deepEqual(asked, []);
  assert.deepEqual(await CHECKS.search(ctx({})), { state: "ok", detail: "Idle: answers" });
  assert.deepEqual(asked, ["search"], "idle: asked");
  assert.equal((await CHECKS.chat(ctx({}))).state, "off", "no chat model deployment set");
  assert.equal(CHECKS.cpu(ctx({})).state, "degraded");
  assert.equal(CHECKS.memory(ctx({})).state, "ok");
  assert.match(CHECKS.restarts({ ...ctx({}), starts: [telemetry.startedAt] }).detail, /^Up since .* · 0 restarts in 24 hours$/);
  // Teams' and Infobip's calls are measured like every other service's, so their checks can judge them.
  assert.equal(classify("https://smba.trafficmanager.net/emea/v3/conversations/a/activities"), "teams");
  assert.equal(classify("https://xyz.api.infobip.com/sms/2/text/advanced"), "infobip-sms");
  assert.equal(classify("https://xyz.api.infobip.com/whatsapp/1/message/text"), "infobip-whatsapp");
});

test("the Azure resources watched are the deployment's own: found from its container app, identity and endpoints", async () => {
  const rg = `/subscriptions/${SUB}/resourceGroups/rg-contoso-ops`;
  const acsId = `${rg}/providers/Microsoft.Communication/CommunicationServices/acs-contoso`;
  const graph = {
    anchors: [
      { id: `${rg}/providers/Microsoft.App/containerApps/ca-contoso-ops`, name: "ca-contoso-ops", type: "microsoft.app/containerapps", subscriptionId: SUB, resourceGroup: "rg-contoso-ops" },
      { id: acsId, name: "acs-contoso", type: "microsoft.communication/communicationservices", subscriptionId: SUB, resourceGroup: "rg-contoso-ops" },
    ],
    rows: [
      { id: `${rg}/providers/Microsoft.App/containerApps/ca-contoso-ops`, name: "ca-contoso-ops", type: "microsoft.app/containerapps", location: "qatarcentral", state: "Running", environmentId: `${rg}/providers/Microsoft.App/managedEnvironments/cae-contoso`, cpu: 1, memory: "2Gi" },
      { id: `${rg}/providers/Microsoft.App/managedEnvironments/cae-contoso`, name: "cae-contoso", type: "microsoft.app/managedenvironments", location: "qatarcentral", state: "Succeeded", logsCustomerId: "c-1" },
      { id: `${rg}/providers/Microsoft.ManagedIdentity/userAssignedIdentities/id-contoso-ops`, name: "id-contoso-ops", type: "microsoft.managedidentity/userassignedidentities", location: "qatarcentral", clientId: CLIENT_ID, principalId: PRINCIPAL_ID },
      { id: `${rg}/providers/Microsoft.ManagedIdentity/userAssignedIdentities/id-someone-else`, name: "id-someone-else", type: "microsoft.managedidentity/userassignedidentities", clientId: "00000000-0000-4000-8000-000000000000" },
      { id: acsId, name: "acs-contoso", type: "microsoft.communication/communicationservices", location: "global", dataLocation: "UAE", state: "Succeeded", linkedDomains: [`${rg}/providers/Microsoft.Communication/emailServices/email-contoso/domains/AzureManagedDomain`] },
      { id: `${rg}/providers/Microsoft.Communication/emailServices/email-contoso`, name: "email-contoso", type: "microsoft.communication/emailservices", location: "global", state: "Succeeded" },
      { id: `${rg}/providers/Microsoft.Communication/emailServices/email-other`, name: "email-other", type: "microsoft.communication/emailservices", location: "global", state: "Succeeded" },
      { id: `${rg}/providers/Microsoft.EventGrid/systemTopics/acs-contoso-events`, name: "acs-contoso-events", type: "microsoft.eventgrid/systemtopics", location: "global", state: "Succeeded", source: acsId.replace("rg-contoso-ops", "RG-Contoso-Ops") },
      { id: `${rg}/providers/Microsoft.CognitiveServices/accounts/ai-contoso`, name: "ai-contoso", type: "microsoft.cognitiveservices/accounts", location: "qatarcentral", state: "Succeeded", subdomain: "ai-contoso" },
      { id: `${rg}/providers/Microsoft.Search/searchServices/srch-contoso`, name: "srch-contoso", type: "microsoft.search/searchservices", location: "qatarcentral", state: "running" },
      { id: `${rg}/providers/Microsoft.Storage/storageAccounts/stcontoso`, name: "stcontoso", type: "microsoft.storage/storageaccounts", location: "qatarcentral", state: "Succeeded", sku: { name: "Standard_LRS", tier: "Standard" } },
      { id: `${rg}/providers/Microsoft.OperationalInsights/workspaces/log-contoso`, name: "log-contoso", type: "microsoft.operationalinsights/workspaces", location: "qatarcentral", customerId: "c-1" },
      { id: `${rg}/providers/Microsoft.KeyVault/vaults/kv-contoso`, name: "kv-contoso", type: "microsoft.keyvault/vaults", location: "qatarcentral", state: "Succeeded" },
      { id: `${rg}/providers/microsoft.insights/metricalerts/alr-contoso-cpu`, name: "alr-contoso-cpu", type: "microsoft.insights/metricalerts", location: "global" },
    ],
    roles: [
      { scope: acsId, roleName: "Contributor" },
      { scope: rg, roleName: "Monitoring Reader" },
    ],
  };
  const asked = [];
  azureApi.token = async () => "token";
  azureApi.fetch = async (url, init = {}) => {
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    asked.push(`${init.method ?? "GET"} ${new URL(url).pathname}`);
    if (url.includes("Microsoft.ResourceGraph")) {
      const { query } = JSON.parse(init.body);
      return json({ data: query.startsWith("authorizationresources") ? graph.roles : query.includes("project id, name, type, subscriptionId, resourceGroup") ? graph.anchors : graph.rows });
    }
    if (url.includes("availabilityStatuses")) return json({ properties: { availabilityState: "Available", summary: "This resource is available" } });
    if (url.includes("/metrics") || url.includes("Alerts") || url.includes("alerts")) return json({ value: [] });
    if (url.includes("/containerApps/ca-contoso-ops?")) return json({ id: graph.rows[0].id, location: "Qatar Central", properties: { runningStatus: "Running", template: { containers: [{ resources: { cpu: 1, memory: "2Gi" } }] } } });
    return json({ error: { message: "not in the test" } }, 404);
  };
  const query = anchorQuery({ app: "ca-contoso-ops", clientId: CLIENT_ID, acs: "acs-contoso", search: "srch-contoso", voiceLive: "ai-contoso", chat: "ai-contoso", embeddings: "ai-contoso", docIntel: "ai-contoso", sqlServer: null, queues: [] });
  assert.match(query, /name =~ 'ca-contoso-ops'/);
  assert.match(query, /properties\.clientId\) =~ 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'/);
  assert.ok(!/sql\/servers/.test(query), "no SQL server set: none looked for");
  assert.match(anchorQuery({ app: "x'y", clientId: null, queues: [] }), /name =~ 'x\\'y'/, "a quote cannot break out of the query");

  await cloudHealth.refresh();
  assert.ok(asked.filter((a) => a.startsWith("POST")).length >= 3, "Resource Graph: the anchors, the resource group, the identity's role assignments");
  assert.deepEqual(Object.keys(RESOURCE_KEYS).sort(), ["acs", "app", "email", "environment", "eventgrid", "extra:email-other", "extra:kv-contoso", "files", "foundry", "identity", "logs", "openai", "search"].sort(), "the rest of the resource group is watched too, never another identity or an alert rule");
  assert.equal(RESOURCE_KEYS.email.endsWith("/email-contoso"), true, "the email service whose domain sends the agents' email");
  assert.equal(RESOURCE_KEYS.openai, RESOURCE_KEYS.foundry, "one AI resource serves the voice and the models");
  assert.deepEqual(cloudHealth.groups().map((g) => g.resourceGroup), ["rg-contoso-ops"]);
  const app = cloudHealth.info("app");
  assert.deepEqual([app.region, app.plan, app.running], ["Qatar Central", "Consumption · 1 vCPU · 2 GiB", true]);
  assert.equal(cloudHealth.info("acs").region, "Global (data in UAE)");

  // The Live architecture and the Trust center use the same names now.
  const topology = estate.topology;
  assert.equal(topology.zones.find((z) => z.id === "core").label, "Azure Container Apps · Qatar Central");
  assert.deepEqual(["app", "identity", "eventgrid", "acs-email"].map((n) => topology.nodes.find((x) => x.id === n)?.resource), ["ca-contoso-ops", "id-contoso-ops", "acs-contoso-events", "email-contoso"]);
  assert.equal(topology.nodes.find((n) => n.id === "voicelive").region, "Qatar Central");
  const g = governanceView({ get: () => undefined });
  assert.equal(g.app.identity, "id-contoso-ops");
  assert.equal(g.app.principalId, PRINCIPAL_ID);
  assert.match(g.accessVerifiedAt, /^\d{4}-\d{2}-\d{2}$/);
  const acs = g.access.find((a) => a.service === "Azure Communication Services");
  assert.deepEqual([acs.resource, acs.grant], ["acs-contoso", "Contributor"]);
  assert.equal(g.access.find((a) => a.service === "Azure Monitor · Resource Health").resource, "The deployment's resource group (rg-contoso-ops)");
  assert.ok(g.access.some((a) => a.service.startsWith("Microsoft Foundry (Voice Live, models")), "one row for the one AI resource");
  assert.ok(!g.access.some((a) => a.service === "Azure OpenAI"));
  const all = JSON.stringify({ g, topology });
  for (const name of DEMO_NAMES.filter((n) => n !== "Sweden Central")) assert.ok(!all.includes(name), `${name} is not this deployment's`);

  // The Azure resources check, and the setting that stops watching them.
  assert.match(CHECKS.azure().detail, new RegExp(`^${new Set(Object.values(RESOURCE_KEYS)).size} resources in 1 resource group · \\d+ of \\d+ available`));
  await settings.save("monitoring.azure", { watch: false });
  await cloudHealth.refresh();
  assert.deepEqual(Object.keys(RESOURCE_KEYS), []);
  assert.equal(CHECKS.azure().state, "off");
  await settings.reset("monitoring.azure");
});

test("assign() never takes another identity, a master database or an alert rule for the app's", () => {
  const rg = `/subscriptions/${SUB}/resourceGroups/rg-x`;
  const rows = [
    { id: `${rg}/providers/Microsoft.ManagedIdentity/userAssignedIdentities/id-other`, name: "id-other", type: "microsoft.managedidentity/userassignedidentities", clientId: "00000000-0000-4000-8000-000000000001" },
    { id: `${rg}/providers/Microsoft.Sql/servers/sql-x/databases/master`, name: "master", type: "microsoft.sql/servers/databases" },
    { id: `${rg}/providers/Microsoft.Sql/servers/sql-x/databases/designer`, name: "designer", type: "microsoft.sql/servers/databases" },
    { id: `${rg}/providers/microsoft.insights/activitylogalerts/alr-x`, name: "alr-x", type: "microsoft.insights/activitylogalerts" },
  ];
  const out = assign(rows, { app: null, clientId: CLIENT_ID, queues: [], sqlServer: "sql-x", sqlDatabase: "designer" });
  assert.deepEqual([...out.keys()], ["sql"]);
  assert.ok(out.get("sql").id.endsWith("/databases/designer"));
  // The chat model on the voice resource, the embeddings on another: the map's embeddings node is the other one.
  const ai = (name) => ({ id: `${rg}/providers/Microsoft.CognitiveServices/accounts/${name}`, name, type: "microsoft.cognitiveservices/accounts", subdomain: name });
  const models = assign([ai("ai-voice"), ai("ai-embed")], { voiceLive: "ai-voice", chat: "ai-voice", embeddings: "ai-embed", queues: [] });
  assert.deepEqual([models.get("foundry").name, models.get("openai").name], ["ai-voice", "ai-embed"]);
});

test("the incidents and the deliveries are kept in SYSTEM_HEALTH_FILE", async () => {
  let data = null;
  for (let i = 0; i < 40 && !data?.incidents?.length; i++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    try {
      data = JSON.parse(fs.readFileSync(FILES.SYSTEM_HEALTH_FILE, "utf8"));
    } catch {
      data = null;
    }
  }
  assert.equal(data.version, 1);
  assert.ok(data.incidents.some((i) => i.check === "dynamics" && i.status === "recovered" && i.alerts.length >= 4));
  assert.ok(data.deliveries.some((d) => d.kind === "test" && d.rule === "Draft"));
  assert.ok(data.starts.includes(telemetry.startedAt), "this start, for the restarts check");
  assert.ok(data.checks.dynamics.state === "ok" && data.checks.dynamics.since);
});
