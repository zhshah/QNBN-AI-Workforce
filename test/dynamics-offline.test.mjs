// Dynamics 365 configured but unreachable (its trial environment deleted, so DNS fails with ENOTFOUND): the app stays
// calm. The first request that gets no answer marks the environment as reconnecting (one line in the log), later ones
// fail at once instead of retrying, the agents' writes wait to sync and never throw into a mission, the screens read
// "reconnecting", and once Dynamics 365 answers again what waited is written. One environment serving Sales and Customer
// Service counts once. Nothing here reaches Azure or Dynamics 365: fetch and the app's identity are stubbed.
import { after, mock, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DEAD = "https://org0dead01.crm4.dynamics.com";
// The same environment as Sales, written another way (capitals, a trailing slash): still one environment.
const SALES = `${DEAD.toUpperCase()}/`;
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "d365-offline-"));
for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
Object.assign(process.env, { D365_SERVICE_URL: DEAD, D365_SALES_URL: SALES, D365_CONTACT_CENTER_URL: "", D365_READ_URL: "", D365_OUTBOX_FILE: path.join(DIR, "outbox.json"), QNBN_FILE: path.join(DIR, "qnbn.json"), QNBN_INVENTORY_FILE: path.join(DIR, "inventory.json") });
// The stores still write after the last test: the folder goes when the process does.
process.on("exit", () => fs.rmSync(DIR, { recursive: true, force: true }));

// Dynamics 365's Web API: no answer at all while `down` (as a deleted environment), else it takes every request.
let down = true;
const calls = [];
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  const method = init.method ?? "GET";
  if (!u.hostname.endsWith(".dynamics.com")) throw new Error(`Unexpected request to ${u.hostname}`);
  calls.push(`${method} ${u.pathname.replace("/api/data/v9.2/", "")}`);
  if (down) throw new TypeError("fetch failed", { cause: Object.assign(new Error(`getaddrinfo ENOTFOUND ${u.hostname}`), { code: "ENOTFOUND" }) });
  if (method === "GET") return Response.json(u.pathname.endsWith("/WhoAmI") ? { UserId: "00000000-0000-4000-8000-000000000001" } : { value: [] });
  if (method === "POST") return Response.json({ activityid: "00000000-0000-4000-8000-0000000000a1", qnbn_vendorworkorderid: "00000000-0000-4000-8000-0000000000b1" }, { status: 201 });
  return new Response(null, { status: 204 });
};

const { credential } = await import("../server/azure.js");
credential.getToken = async () => ({ token: "test", expiresOnTimestamp: Date.now() + 3_600_000 });
const { DynamicsOffline, dynamicsHealth, offline } = await import("../server/d365-health.js");
const { Dataverse, DataverseError } = await import("../server/dataverse.js");
const { outbox } = await import("../server/d365-outbox.js");
const { crmActivity } = await import("../server/crm-activity.js");
const { vendorDirectory } = await import("../server/vendor-directory.js");
const { designerData } = await import("../server/designer-data.js");
const { industry } = await import("../server/industry.js");
const { qnbn } = await import("../server/qnbn.js");
const { missingTable, qnbnDynamics } = await import("../server/qnbn-dynamics.js");
const { networkCrm } = await import("../server/network-crm.js");
const { distinctRoles, dynamics } = await import("../server/dynamics.js");
const { crmMode, missionCasesIn } = await import("../server/crm-ops.js");
const { runD365ForTests, runVendorForTests } = await import("../server/playbooks/custom.js");

// QNBN's edition is the running one (its sync writes only then).
const telecom = industry.pack("telecom");
industry.active = () => telecom;

const lines = [];
for (const level of ["log", "warn", "error"]) mock.method(console, level, (...args) => lines.push(args.join(" ")));
const saying = (pattern) => lines.filter((line) => pattern.test(line));
// The retries and the background check wait on timers: these tests move the clock on instead of waiting.
mock.timers.enable({ apis: ["setTimeout"] });
after(() => mock.timers.reset());
const turn = () => new Promise((resolve) => setImmediate(resolve));
async function settle(promise, stepMs = 4000) {
  let done = false;
  promise.then(
    () => (done = true),
    () => (done = true),
  );
  for (let i = 0; i < 40 && !done; i++) {
    await turn();
    if (!done) mock.timers.tick(stepMs);
  }
  return promise;
}
async function until(check) {
  for (let i = 0; i < 200 && !check(); i++) await turn();
  return check();
}

qnbnDynamics.start();

test("a request without an answer is a network failure; an answer, even a refusal, is not", () => {
  assert.ok(offline(new TypeError("fetch failed", { cause: { code: "ENOTFOUND" } })));
  assert.ok(offline(Object.assign(new Error("connect ECONNREFUSED 10.0.0.4:443"), { code: "ECONNREFUSED" })));
  assert.ok(offline(new DynamicsOffline("org.crm4.dynamics.com", "ENOTFOUND")));
  assert.ok(!offline(new DataverseError(404, "0x80060888", "GET /qnbn_spareparts: HTTP 404 Resource not found for the segment 'qnbn_spareparts'.")));
  assert.ok(!offline(new DataverseError(503, null, "HTTP 503 Service Unavailable")));
  assert.ok(!offline(new Error("CredentialUnavailableError: no managed identity")));
});

test("the first request without an answer marks the environment reconnecting (one line); then requests fail at once", async () => {
  const whoAmI = () => calls.filter((c) => c === "GET WhoAmI").length;
  await assert.rejects(settle(new Dataverse(DEAD).get("WhoAmI")), (error) => offline(error) && !(error instanceof DynamicsOffline));
  assert.equal(whoAmI(), 5, `tried once and again four times (1, 2, 4 and 8 seconds apart): ${calls.join(", ")}`);
  assert.equal(dynamicsHealth.view().state, "reconnecting");
  assert.equal(dynamicsHealth.view().reason, "its address does not resolve");
  const made = calls.length;
  await assert.rejects(new Dataverse(DEAD).get("contacts?$top=1"), DynamicsOffline);
  // Sales at the same address, written another way, is the same environment.
  await assert.rejects(new Dataverse(SALES).get("opportunities?$top=1"), DynamicsOffline);
  assert.equal(calls.length, made, "no request reaches the network while it is reconnecting");
  assert.equal(saying(/does not answer/).length, 1, "one line for the environment, not one per request");
  assert.match(saying(/does not answer/)[0], /Dynamics 365 Customer Service and Sales \(org0dead01\.crm4\.dynamics\.com\) does not answer \(ENOTFOUND\)/);
});

test("a mission's writes wait to sync instead of failing, and nothing is logged per write", async () => {
  const before = lines.length;
  const made = calls.length;
  const task = await crmActivity({ kind: "task", regarding: "client:ACC-OOREDOO", subject: "Renew the framework agreement", description: "Notice is due in 60 days" });
  assert.equal(task.status, "queued");
  assert.match(task.detail, /reconnecting.*waits to sync/);
  // A designed mission: its vendor step raises a work order and its Dynamics 365 step records a task on the case. Both
  // wait to sync, both steps are done and the mission goes on to its next step.
  const missions = new Map();
  const engine = {
    get: (id) => missions.get(id),
    update: async (id, fn) => (fn(missions.get(id)), missions.get(id)),
    step: (x, key, patch) => Object.assign(x.steps.find((s) => s.key === key), patch),
    permitted: async () => ({ ok: true }),
  };
  const vendorStep = { id: "s1", type: "vendor", agent: "transport", title: "Choose the splicing vendor", category: "Fibre splicing & restoration", service: "", area: "", strategy: "fastest", workOrder: true, capture: "Splicing crew", next: "s2" };
  const caseStep = { id: "s2", type: "d365", agent: "operations", title: "P1 major incident on LUS-WB-02", detail: "Splicing crew: {Splicing crew}", next: "s3" };
  missions.set("WF-OFF001", { id: "WF-OFF001", status: "working", steps: [], data: { scenario: { name: "Fibre cut", steps: [vendorStep, caseStep] }, record: { source: "cases", id: "TT-26-30001", name: "TT-26-30001 · Fibre cut", recipient: "client:ACC-OOREDOO", values: {} }, visits: [], log: [] } });
  assert.equal(await runVendorForTests(engine, "WF-OFF001", vendorStep), "s2");
  const [chosen] = missions.get("WF-OFF001").steps;
  assert.equal(chosen.status, "done");
  assert.match(chosen.detail, /work order VWO-\S+ \(waiting to sync: Dynamics 365 is reconnecting\)/);
  // What dynamics.missionTask answers while Customer Service is away: the task waits with the mission.
  const keep = mock.method(dynamics, "missionTask", async () => ({ status: "queued", detail: "Dynamics 365 is reconnecting: the task waits with the mission" }));
  try {
    assert.equal(await runD365ForTests(engine, "WF-OFF001", caseStep), "s3");
  } finally {
    keep.mock.restore();
  }
  const recorded = missions.get("WF-OFF001").steps[1];
  assert.deepEqual([recorded.status, recorded.sync], ["done", "waiting"]);
  assert.equal(missions.get("WF-OFF001").data.log.at(-1).result, "queued");
  qnbn.emit("invoice", { type: "run", period: "2099-01" });
  assert.ok(await until(() => qnbnDynamics.view().waitingCount === 1), "QNBN's sync keeps the change");
  assert.equal(outbox.size, 2);
  assert.equal(dynamicsHealth.waiting(), 3);
  assert.deepEqual(qnbnDynamics.view().waiting.map((w) => w.what), ["billing run 2099-01"]);
  assert.equal(qnbnDynamics.view().errors, 0, "waiting is not an error");
  assert.equal(calls.length, made, "still nothing reaches the network");
  assert.equal(lines.length, before, "no line per write");
});

test("the screens read reconnecting, show the app's own records and link nowhere", async () => {
  const health = dynamicsHealth.view();
  assert.equal(health.state, "reconnecting");
  assert.equal(health.waiting, 3);
  assert.equal(health.environments.length, 1, "Sales and Customer Service share one environment");
  assert.equal(health.environments[0].roles, "Dynamics 365 Customer Service and Sales");

  const crm = await networkCrm();
  assert.equal(crm.connected, false);
  assert.equal(crm.health.state, "reconnecting");
  assert.equal(crm.links.app, null, "no link into an environment that does not answer");
  assert.deepEqual(crm.links.lists, {});

  const found = await designerData.query({ source: "clients", filters: [], limit: 5 }, { edition: "telecom", force: true });
  assert.ok(found.total > 0, "QNBN's own clients stand in");
  assert.equal(found.reconnecting, true);
  assert.equal(found.note, "Dynamics 365 is reconnecting: QNBN's own records are shown until it answers again");

  const vendors = await vendorDirectory.page({ force: true });
  assert.equal(vendors.reconnecting, true);
  assert.equal(vendors.source, "built-in");
  assert.match(vendors.error, /^Dynamics 365 is reconnecting/);
  assert.deepEqual(vendors.links, { list: null, workOrders: null });
});

test("when Dynamics 365 answers again, the background check finds it and what waited is written once", async () => {
  down = false;
  const before = calls.length;
  // The background check runs 30 seconds after the failure.
  mock.timers.tick(30_000);
  assert.ok(await until(() => dynamicsHealth.view().state === "connected"), "the check found it");
  assert.ok(await until(() => outbox.size === 0 && qnbnDynamics.view().waitingCount === 0), "nothing waits any more");
  mock.timers.tick(1000);
  await until(() => qnbnDynamics.view().log.some((e) => e.what.startsWith("catch-up")));
  const made = calls.slice(before);
  assert.ok(made.includes("GET WhoAmI"), "one light check first");
  assert.equal(made.filter((c) => c === "POST tasks").length, 1, "the task is written once");
  assert.equal(made.filter((c) => c === "POST qnbn_vendorworkorders").length, 1, "the work order is written once");
  assert.ok(qnbnDynamics.view().log.some((e) => e.ok && e.what === "billing run 2099-01"), "QNBN's change is written");
  assert.equal(qnbnDynamics.view().errors, 0);
  assert.equal(saying(/answers again after/).length, 1, "one line when it is back");
  assert.match(saying(/answers again after/)[0], /writing the 3 changes that waited/);
  assert.equal(dynamicsHealth.view().waiting, 0);
});

test("one environment serving Sales and Customer Service is written and read once; one without the hotel's tables is left out", () => {
  const envs = { sales: { url: SALES }, service: { url: DEAD } };
  assert.deepEqual(distinctRoles(envs, ["service", "sales"]), ["service"]);
  assert.deepEqual(distinctRoles(envs, ["sales", "service"]), ["sales"]);
  assert.deepEqual(distinctRoles({ ...envs, contactCenter: { url: "https://org0cc.crm4.dynamics.com" } }, ["service", "sales", "contactCenter"]), ["service", "contactCenter"]);
  assert.deepEqual(distinctRoles({ service: { url: DEAD, hotel: false }, contactCenter: { url: "https://org0cc.crm4.dynamics.com" } }, ["service", "contactCenter"]), ["contactCenter"]);
  assert.deepEqual(dynamicsHealth.configured(), [DEAD]);
});

test("tables an environment lacks are named once, and missions are not cases where the hotel's tables are missing", () => {
  assert.equal(missingTable(new DataverseError(404, "0x80060888", "PATCH /qnbn_serviceorders(qnbn_name='ORD-26-7001'): HTTP 404 Resource not found for the segment 'qnbn_serviceorders'.")), "qnbn_serviceorders");
  assert.equal(missingTable(new DataverseError(400, "0x80060888", "PATCH /contacts: HTTP 400 Could not find a property named 'thur_guestid' on type 'Microsoft.Dynamics.CRM.contact'.")), "thur_guestid");
  assert.equal(missingTable(new DataverseError(403, null, "POST /incidents: HTTP 403 Principal user is missing prvCreateIncident privilege")), null);
  assert.equal(crmMode({ type: "custom" }), "live");
  missionCasesIn(() => false);
  assert.equal(crmMode({ type: "custom" }), "off");
  missionCasesIn(() => true);
});
