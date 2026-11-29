// Integration Hub › Outbound webhooks (server/webhooks.js, server/routes/platform-events.js): the platform's events are
// POSTed to the receivers that subscribe to them, signed with each subscription's secret (shown once, kept in its own
// file, never in a read), tried again with backoff, paused after 20 failures in a row and resumed by a person. Loopback,
// link-local and metadata addresses are refused, private ones unless allowed, and an address is checked again as each
// connection is made. A local HTTP server is the receiver; nothing else is reached and every file is temporary.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] = value;
delete process.env.PUBLIC_HOSTNAME;
const tmp = (name) => path.join(os.tmpdir(), `webhooks-${process.pid}-${name}.json`);
const FILES = { WEBHOOKS_FILE: tmp("webhooks"), WEBHOOKS_SECRETS_FILE: tmp("webhook-secrets"), PLATFORM_EVENTS_FILE: tmp("events"), PLATFORM_ACTIONS_FILE: tmp("actions"), ACCESS_FILE: tmp("access"), SETTINGS_FILE: tmp("settings"), AGENT_ACCESS_FILE: tmp("agent-access"), GUARDRAILS_FILE: tmp("guardrails") };
Object.assign(process.env, FILES);
process.on("exit", () => {
  for (const f of Object.values(FILES)) fs.rmSync(f, { force: true });
});

const { platformEvents } = await import("../server/platform-events.js");
const { webhooks, addressClass, addressForm, maskedAddress, flatten, verifySignature } = await import("../server/webhooks.js");
const { defineEventTypes } = await import("../server/platform-events-wiring.js");
const { settle } = await import("../server/store.js");
defineEventTypes();

const admin = { kind: "presenter", id: "presenter", name: "Aisha Al-Thani" };
const audits = [];
const received = [];
let answer = () => 200;
const receiver = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (chunk) => chunks.push(chunk));
  req.on("end", () => {
    const body = Buffer.concat(chunks).toString("utf8");
    received.push({ url: req.url, headers: req.headers, body });
    const status = answer(req, body);
    res.writeHead(status, { "Content-Type": "text/plain" }).end(status >= 300 ? "the receiver is down for maintenance" : "ok");
  });
});
await new Promise((resolve) => receiver.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${receiver.address().port}`;
after(() => {
  webhooks.stop();
  receiver.close();
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(check, what, ms = 5_000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    await platformEvents.drain();
    await webhooks.idle();
    if (check()) return;
    await sleep(10);
  }
  assert.fail(`Timed out waiting for ${what}`);
}
const signatureOf = (secret, body) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
const readFile = (file) => fs.readFileSync(file, "utf8");

async function fresh() {
  await webhooks.resetForTests();
  platformEvents.resetForTests();
  webhooks.useAudit((who, entry) => audits.push({ who: who?.name, ...entry }));
  webhooks.start();
  received.length = 0;
  audits.length = 0;
  answer = () => 200;
}

test("a subscription's secret is shown once, kept in its own file and never in a read", async () => {
  await fresh();
  const out = await webhooks.create({ name: "Receiver", url: `${base}/hook`, events: ["test.ping"] }, admin);
  assert.match(out.secret, /^[A-Za-z0-9_-]{43}$/, "32 random bytes");
  assert.equal(out.webhook.status, "on");
  assert.deepEqual(out.webhook.secret.source, "app");
  const id = out.webhook.id;
  const reads = JSON.stringify([webhooks.list(), webhooks.view(id), webhooks.deliveries(id), out.webhook]);
  assert.ok(!reads.includes(out.secret), "no read carries the secret");
  await settle();
  assert.ok(readFile(FILES.WEBHOOKS_SECRETS_FILE).includes(out.secret), "kept with the secrets");
  assert.ok(!readFile(FILES.WEBHOOKS_FILE).includes(out.secret), "never with the subscriptions");
  assert.equal(audits.at(-1).action, "Created the outbound webhook “Receiver”");
  assert.equal(audits.at(-1).who, "Aisha Al-Thani");

  await assert.rejects(() => webhooks.create({ name: "x", url: "", events: [] }, admin), (error) => error.status === 400 && error.errors.length === 3);
});

test("a delivery is a signed POST with the event's headers; conditions choose the events", async () => {
  await fresh();
  const { webhook, secret } = await webhooks.create({ name: "Receiver", url: `${base}/hook`, events: ["test.ping"] }, admin);
  const event = platformEvents.publish("test.ping", { n: 1 }, { summary: "Ping", correlationId: "WF-123ABC" });
  platformEvents.publish("test.other", { n: 1 });
  await waitFor(() => received.length === 1, "the delivery");
  const [r] = received;
  assert.equal(r.url, "/hook");
  assert.equal(r.headers["content-type"], "application/json; charset=utf-8");
  assert.equal(r.headers["x-platform-event"], "test.ping");
  assert.equal(r.headers["x-platform-event-id"], event.id);
  assert.equal(r.headers["x-platform-delivery-attempt"], "1");
  assert.equal(r.headers["x-platform-signature"], signatureOf(secret, r.body), "HMAC-SHA256 of the raw body, hex, as the TM Forum listeners");
  assert.ok(verifySignature(secret, r.body, r.headers["x-platform-signature"]));
  assert.ok(!verifySignature("another secret", r.body, r.headers["x-platform-signature"]));
  assert.deepEqual(JSON.parse(r.body), event, "the envelope as it is");
  const log = webhooks.deliveries(webhook.id).deliveries;
  assert.deepEqual([log[0].ok, log[0].status, log[0].eventId, log[0].attempt], [true, 200, event.id, 1]);

  await webhooks.update(webhook.id, { where: [{ field: "n", op: "greater", value: "5" }] }, admin);
  platformEvents.publish("test.ping", { n: 2 });
  platformEvents.publish("test.ping", { n: 9 });
  await waitFor(() => received.length === 2, "the matching event");
  await sleep(30);
  assert.equal(received.length, 2, "the event that fails the condition is not sent");
  assert.equal(JSON.parse(received[1].body).data.n, 9);
});

test("the Power Automate format: flat fields, and the JSON schema of the chosen types", async () => {
  await fresh();
  const { webhook } = await webhooks.create({ name: "Flow", url: `${base}/flow`, events: ["mission.*"], format: "power-automate" }, admin);
  const sample = platformEvents.type("mission.completed").sample;
  const event = platformEvents.publish("mission.completed", { ...sample, missionId: "WF-123ABC" }, { correlationId: "WF-123ABC", subject: { kind: "mission", id: "WF-123ABC", name: "Fibre cut" }, actor: { kind: "agent", name: "Yousef", id: "operations" }, summary: "“Fibre cut” completed" });
  await waitFor(() => received.length === 1, "the delivery");
  const body = JSON.parse(received[0].body);
  assert.deepEqual(body, flatten(event));
  assert.equal(body.eventType, "mission.completed");
  assert.equal(body.correlationId, "WF-123ABC");
  assert.equal(body.actorName, "Yousef");
  assert.equal(body.missionId, "WF-123ABC");
  assert.equal(body.eventSummary, "“Fibre cut” completed");
  assert.equal(body.summary, sample.summary, "the event's own data keeps its names");
  assert.ok(Object.values(body).every((v) => v === null || typeof v !== "object"), "one level of fields");
  const schema = webhooks.view(webhook.id).schema;
  assert.deepEqual(schema.properties.missionId.type, ["string", "null"]);
  assert.deepEqual(schema.properties.practice.type, ["boolean", "null"]);
  assert.deepEqual(schema.properties.waitingFor.type, ["string", "null"], "every mission type's fields");
  assert.equal(schema.properties.eventId.type, "string");
  assert.ok(!schema.properties.orderId, "only the chosen types");
  assert.deepEqual(webhooks.schema("order.updated,monitoring.*", "envelope").schema.properties.data.properties.minutes.type, ["number", "null"]);
  assert.equal(flatten({ id: "EV-1", type: "x.y", data: { clients: ["A", "B"], amount: 5, nested: { a: 1 }, eventType: "clash" } }).clients, "A, B");
  assert.equal(flatten({ id: "EV-1", type: "x.y", data: { nested: { a: 1 }, eventType: "clash" } }).data_eventType, "clash");
});

test("a failed delivery is tried again with backoff until the receiver answers", async () => {
  await fresh();
  webhooks.tune({ retryDelays: [30, 60, 90] });
  let calls = 0;
  answer = () => (++calls <= 2 ? 500 : 200);
  const { webhook } = await webhooks.create({ name: "Flaky", url: `${base}/flaky`, events: ["test.ping"] }, admin);
  const event = platformEvents.publish("test.ping", { n: 1 });
  await waitFor(() => webhooks.deliveries(webhook.id).deliveries.length === 3, "three attempts");
  const log = webhooks.deliveries(webhook.id).deliveries.toReversed();
  assert.deepEqual(log.map((d) => [d.attempt, d.status, d.ok]), [[1, 500, false], [2, 500, false], [3, 200, true]]);
  assert.match(log[0].error, /^HTTP 500: the receiver is down/);
  assert.ok(log[0].next && log[1].next && !log[2].next, "the next try is announced");
  assert.ok(log.every((d) => d.eventId === event.id));
  assert.deepEqual(received.map((r) => r.headers["x-platform-delivery-attempt"]), ["1", "2", "3"]);
  assert.equal(new Set(received.map((r) => r.headers["x-platform-event-id"])).size, 1, "the same event each time");
  assert.equal(webhooks.view(webhook.id).failures, 0, "a success ends the run of failures");

  // After the last retry it gives up on that event.
  answer = () => 500;
  platformEvents.publish("test.ping", { n: 2 });
  await waitFor(() => webhooks.deliveries(webhook.id).deliveries[0]?.final === true, "the last try");
  assert.equal(webhooks.deliveries(webhook.id).deliveries[0].attempt, 4);
});

test("20 failures in a row pause a subscription until a person resumes it", async () => {
  await fresh();
  webhooks.tune({ retryDelays: [5, 5, 5] });
  answer = () => 503;
  const { webhook } = await webhooks.create({ name: "ServiceNow", url: `${base}/snow`, events: ["test.ping"] }, admin);
  for (let n = 0; n < 6; n++) platformEvents.publish("test.ping", { n });
  await waitFor(() => webhooks.view(webhook.id).status === "paused", "the pause");
  await sleep(40);
  const view = webhooks.view(webhook.id);
  assert.match(view.paused.reason, /^20 deliveries in a row failed \(the last: HTTP 503/);
  assert.equal(received.length, 20, "nothing more once paused (the sixth event and the retries are dropped)");
  assert.equal(view.pending, 0);
  const [last] = webhooks.deliveries(webhook.id).deliveries;
  assert.deepEqual([last.paused, last.final, last.next], [true, true, null], "the log says where it paused");
  const paused = platformEvents.recent({ types: ["webhook.paused"] });
  assert.equal(paused.length, 1);
  assert.equal(paused[0].data.subscriptionId, webhook.id);
  assert.equal(audits.at(-1).action, "Paused the outbound webhook “ServiceNow”");

  platformEvents.publish("test.ping", { n: 99 });
  await sleep(40);
  assert.equal(received.length, 20, "events while it is paused are not sent");

  answer = () => 200;
  await assert.rejects(() => webhooks.resume("WH-000000", admin), { status: 404 });
  const resumed = await webhooks.resume(webhook.id, admin);
  assert.deepEqual([resumed.webhook.status, resumed.webhook.failures], ["on", 0]);
  await assert.rejects(() => webhooks.resume(webhook.id, admin), { status: 409 });
  platformEvents.publish("test.ping", { n: 100 });
  await waitFor(() => received.length === 21, "a delivery after resuming");
  assert.equal(JSON.parse(received[20].body).data.n, 100);
});

test("addresses: loopback, link-local and metadata never; private only when allowed; checked again at each connection", async () => {
  await fresh();
  const DNS = { "intranet.example.test": ["10.1.2.3"], "metadata.example.test": ["169.254.169.254"], "mixed.example.test": ["20.1.2.3", "192.168.1.9"], "receiver.example.test": ["20.1.2.3"] };
  let rebind = null;
  webhooks.tune({ resolve: async (host) => (rebind && host === "rebind.example.test" ? [{ address: rebind, family: 4 }] : host === "rebind.example.test" ? [{ address: "20.9.8.7", family: 4 }] : DNS[host] ? DNS[host].map((address) => ({ address, family: 4 })) : Promise.reject(Object.assign(new Error("not found"), { code: "ENOTFOUND" }))) });

  for (const [address, kind] of [["8.8.8.8", "public"], ["127.0.0.1", "loopback"], ["10.0.0.5", "private"], ["172.20.1.1", "private"], ["192.168.0.1", "private"], ["100.64.0.1", "private"], ["169.254.169.254", "link-local"], ["168.63.129.16", "metadata"], ["0.0.0.0", "reserved"], ["::1", "loopback"], ["::ffff:127.0.0.1", "loopback"], ["::ffff:10.0.0.1", "private"], ["fd12:3456::1", "private"], ["fe80::1", "link-local"], ["fd00:ec2::254", "metadata"], ["2603:1030::1", "public"], ["64:ff9b::a00:1", "private"], ["not an address", "reserved"]]) assert.equal(addressClass(address), kind, address);

  const refused = async (input, pattern) => {
    const error = await webhooks.create({ name: "Receiver", events: ["test.ping"], ...input }, admin).then(() => null, (e) => e);
    assert.ok(error, `${input.url} should be refused`);
    assert.equal(error.status, 400);
    assert.match(error.message, pattern, input.url);
  };
  await refused({ url: "http://receiver.example.test/hook" }, /https:\/\/ only/);
  await refused({ url: "https://user:pass@receiver.example.test/hook" }, /no user name or password/);
  await refused({ url: "https://10.0.0.5/hook" }, /private network address/);
  await refused({ url: "https://intranet.example.test/hook" }, /intranet\.example\.test \(10\.1\.2\.3\): it is a private network address/);
  await refused({ url: "https://mixed.example.test/hook" }, /192\.168\.1\.9/);
  await refused({ url: "https://169.254.169.254/latest/meta-data", allowPrivate: true }, /metadata service or a link-local address/);
  await refused({ url: "https://[fd00:ec2::254]/", allowPrivate: true }, /metadata service/);
  await refused({ url: "https://168.63.129.16/", allowPrivate: true }, /metadata service/);
  await refused({ url: "https://metadata.example.test/", allowPrivate: true }, /never allowed/);
  await refused({ url: "https://[::ffff:127.0.0.1]/hook" }, /loopback/);
  await refused({ url: "https://0.0.0.0/hook" }, /not a public internet address/);
  await refused({ url: "https://nowhere.example.test/hook" }, /does not resolve/);
  const allowed = await webhooks.create({ name: "Inside the VNet", url: "https://intranet.example.test/hook", events: ["test.ping"], allowPrivate: true }, admin);
  assert.equal(allowed.webhook.allowPrivate, true, "a private VNet deployment's receiver");
  await assert.rejects(() => webhooks.update(allowed.webhook.id, { allowPrivate: false }, admin), /private network address/, "switching private addresses off checks the address again");

  // On a hosted deployment localhost is the platform's own server.
  process.env.PUBLIC_HOSTNAME = "workforce.example.test";
  try {
    assert.match(addressForm(`${base}/hook`).problem, /localhost is reached only when the platform runs on a developer's computer/);
    await refused({ url: "https://127.0.0.1/hook" }, /developer's computer/);
    await refused({ url: "http://localhost:7071/api/hook" }, /developer's computer/);
  } finally {
    delete process.env.PUBLIC_HOSTNAME;
  }

  // DNS rebinding: public when it was saved, private when the delivery connects.
  const { webhook } = await webhooks.create({ name: "Rebinding", url: "https://rebind.example.test/hook", events: ["test.ping"] }, admin);
  rebind = "10.0.0.9";
  const before = received.length;
  const out = await webhooks.test(webhook.id, admin);
  assert.equal(out.delivery.ok, false);
  assert.match(out.delivery.error, /^Refused: rebind\.example\.test \(10\.0\.0\.9\): it is a private network address/);
  assert.equal(received.length, before, "no connection was made");
  rebind = "169.254.169.254";
  assert.match((await webhooks.test(webhook.id, admin)).delivery.error, /metadata service/);
});

test("rotating the secret, or naming the deployment's variable (Key Vault) instead", async () => {
  await fresh();
  const created = await webhooks.create({ name: "Receiver", url: `${base}/hook`, events: ["test.ping"] }, admin);
  const id = created.webhook.id;
  const rotated = await webhooks.rotate(id, admin);
  assert.notEqual(rotated.secret, created.secret);
  assert.equal(audits.at(-1).action, "Rotated the signing secret of the outbound webhook “Receiver”");
  platformEvents.publish("test.ping", { n: 1 });
  await waitFor(() => received.length === 1, "a delivery");
  assert.ok(verifySignature(rotated.secret, received[0].body, received[0].headers["x-platform-signature"]), "signed with the new secret");
  assert.ok(!verifySignature(created.secret, received[0].body, received[0].headers["x-platform-signature"]), "the old secret no longer signs");

  await assert.rejects(() => webhooks.update(id, { secret: { source: "environment", variable: "AZURE_CLIENT_SECRET" } }, admin), /starts with WEBHOOK_/);
  process.env.WEBHOOK_TEST_SECRET = "from-key-vault-7c1e9a";
  try {
    const out = await webhooks.update(id, { secret: { source: "environment", variable: "WEBHOOK_TEST_SECRET" } }, admin);
    assert.deepEqual(out.webhook.secret, { source: "environment", variable: "WEBHOOK_TEST_SECRET", set: true, from: "deployment" });
    assert.ok(!JSON.stringify([webhooks.list(), webhooks.view(id)]).includes("from-key-vault-7c1e9a"), "the variable's value is never shown");
    await settle();
    assert.ok(!readFile(FILES.WEBHOOKS_SECRETS_FILE).includes(rotated.secret), "the platform's own secret is forgotten");
    platformEvents.publish("test.ping", { n: 2 });
    await waitFor(() => received.length === 2, "a delivery");
    assert.equal(received[1].headers["x-platform-signature"], signatureOf("from-key-vault-7c1e9a", received[1].body));
    await assert.rejects(() => webhooks.rotate(id, admin), (error) => error.status === 409 && /rotate it there/.test(error.message));
    delete process.env.WEBHOOK_TEST_SECRET;
    const failed = await webhooks.test(id, admin);
    assert.match(failed.delivery.error, /WEBHOOK_TEST_SECRET is not set in the deployment/);
    assert.equal(webhooks.view(id).secret.set, false);
  } finally {
    delete process.env.WEBHOOK_TEST_SECRET;
  }
  // Back to a secret of the platform's own: shown once, like a new one.
  const back = await webhooks.update(id, { secret: { source: "app" } }, admin);
  assert.match(back.secret, /^[A-Za-z0-9_-]{43}$/);
});

test("an address that carries its own key is shown masked and kept with the secrets", async () => {
  await fresh();
  const url = `${base}/workflows/0f3b6c2d9e8a4b7c1d2e3f4a5b6c7d8e/triggers/manual/paths/invoke?api-version=2016-06-01&sp=%2Ftriggers%2Fmanual%2Frun&sv=1.0&sig=K7f3Qp9ZxW2mT8vL1nR4yB6cD0eH5jA3uS`;
  const { webhook } = await webhooks.create({ name: "Power Automate flow", url, events: ["test.ping"], format: "power-automate" }, admin);
  assert.ok(webhook.urlMasked);
  assert.ok(webhook.url.includes("sig=•••") && webhook.url.includes("api-version=2016-06-01"));
  assert.ok(!JSON.stringify(webhooks.list()).includes("K7f3Qp9ZxW2mT8vL1nR4yB6cD0eH5jA3uS"));
  await settle();
  assert.ok(!readFile(FILES.WEBHOOKS_FILE).includes("K7f3Qp9ZxW2mT8vL1nR4yB6cD0eH5jA3uS"));
  assert.ok(readFile(FILES.WEBHOOKS_SECRETS_FILE).includes("K7f3Qp9ZxW2mT8vL1nR4yB6cD0eH5jA3uS"));
  await webhooks.update(webhook.id, { name: "Power Automate: missions", url: webhook.url }, admin);
  platformEvents.publish("test.ping", { n: 1 });
  await waitFor(() => received.length === 1, "a delivery");
  assert.ok(received[0].url.endsWith("&sig=K7f3Qp9ZxW2mT8vL1nR4yB6cD0eH5jA3uS"), "the full address is used");
  assert.deepEqual(maskedAddress(new URL("https://x.example.test/api/hook?code=abc&name=n")), { shown: "https://x.example.test/api/hook?code=•••&name=n", masked: true });
});

test("Test sends webhook.test to that subscription only; deleting one forgets its secret", async () => {
  await fresh();
  const a = await webhooks.create({ name: "Receiver A", url: `${base}/a`, events: ["*"] }, admin);
  await webhooks.create({ name: "Receiver B", url: `${base}/b`, events: ["*"] }, admin);
  const out = await webhooks.test(a.webhook.id, admin);
  assert.deepEqual([out.delivery.ok, out.delivery.status, out.delivery.test], [true, 200, true]);
  await sleep(40);
  await platformEvents.drain();
  await webhooks.idle();
  assert.deepEqual(received.map((r) => [r.url, r.headers["x-platform-event"]]), [["/a", "webhook.test"]]);
  assert.equal(JSON.parse(received[0].body).data.subscriptionId, a.webhook.id);
  assert.equal(platformEvents.get(out.event.id).actor.name, "Aisha Al-Thani");
  assert.equal(audits.at(-1).action, "Sent a test event to the outbound webhook “Receiver A”");

  answer = () => 302;
  assert.match((await webhooks.test(a.webhook.id, admin)).delivery.error, /redirect \(HTTP 302\), which is not followed/);

  await webhooks.update(a.webhook.id, { enabled: false }, admin);
  platformEvents.publish("test.ping", {});
  await sleep(30);
  await platformEvents.drain();
  await webhooks.idle();
  assert.deepEqual(received.slice(2).map((r) => r.url), ["/b"], "a subscription switched off receives nothing");

  await webhooks.remove(a.webhook.id, admin);
  await settle();
  assert.ok(!readFile(FILES.WEBHOOKS_SECRETS_FILE).includes(a.secret));
  await assert.rejects(() => webhooks.test(a.webhook.id, admin), { status: 404 });
  assert.equal(audits.at(-1).action, "Deleted the outbound webhook “Receiver A”");
});

test("the routes: permissions, reads without secrets, and the live stream at most 20 a second", async () => {
  await fresh();
  const express = (await import("express")).default;
  const { ruleFor, readRuleFor } = await import("../server/access.js");
  const routes = await import("../server/routes/platform-events.js");
  assert.equal(ruleFor("POST", "/api/integrations/webhooks").permission, "*");
  assert.equal(ruleFor("PUT", "/api/integrations/webhooks/WH-ABC123").permission, "*");
  assert.equal(ruleFor("DELETE", "/api/integrations/webhooks/WH-ABC123").permission, "*");
  for (const verb of ["test", "rotate", "resume"]) assert.equal(ruleFor("POST", `/api/integrations/webhooks/sample/${verb}`).unmapped, undefined, verb);
  assert.equal(readRuleFor("/api/platform-events/catalog").permission, "role");
  assert.equal(readRuleFor("/api/platform-events").permission, "view.operations");
  assert.equal(readRuleFor("/api/platform-events/EV-1").permission, "view.operations");
  assert.equal(readRuleFor("/api/integrations/webhooks").permission, "integrations.manage");
  assert.equal(readRuleFor("/api/integrations/webhooks/WH-ABC123/deliveries").permission, "integrations.manage");

  const app = express();
  app.use(express.json());
  const errorRoute = (handler) => async (req, res) => {
    try {
      res.json(await handler(req));
    } catch (error) {
      if (!error.status) throw error;
      res.status(error.status).json({ error: error.message, ...(error.errors ? { errors: error.errors } : {}) });
    }
  };
  const adminRoute = (handler) => errorRoute((req) => handler(req, admin));
  const pushed = [];
  await routes.default(app, { adminRoute, errorRoute, broadcast: (message) => pushed.push({ ...message, at: Date.now() }) });
  webhooks.useAudit((who, entry) => audits.push({ who: who?.name, ...entry }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const api = (p, init = {}) => fetch(`http://127.0.0.1:${server.address().port}${p}`, { ...init, headers: { "Content-Type": "application/json" } }).then(async (r) => ({ status: r.status, text: await r.text() }));
  try {
    const catalog = JSON.parse((await api("/api/platform-events/catalog")).text).types;
    const completed = catalog.find((t) => t.type === "mission.completed");
    assert.ok(completed.fields.some((x) => x.key === "missionId") && completed.sample.missionId);

    const created = await api("/api/integrations/webhooks", { method: "POST", body: JSON.stringify({ name: "Receiver", url: `${base}/hook`, events: ["mission.completed"] }) });
    assert.equal(created.status, 200);
    const { webhook, secret } = JSON.parse(created.text);
    for (const p of ["/api/integrations/webhooks", `/api/integrations/webhooks/${webhook.id}`, `/api/integrations/webhooks/${webhook.id}/deliveries`, "/api/integrations/webhooks/schema?types=mission.*"]) {
      const read = await api(p);
      assert.equal(read.status, 200, p);
      assert.ok(!read.text.includes(secret), `${p} never returns the secret`);
    }
    const wrong = await api("/api/integrations/webhooks", { method: "POST", body: JSON.stringify({ name: "Receiver", url: "http://example.test/hook", events: ["Not A Type"] }) });
    assert.equal(wrong.status, 400);
    assert.equal(JSON.parse(wrong.text).errors.length, 2);
    assert.equal((await api("/api/integrations/webhooks/WH-000000")).status, 404);
    assert.equal((await api("/api/platform-events?types=Not%20A%20Type")).status, 400);

    const event = platformEvents.publish("mission.completed", { missionId: "WF-123ABC" }, { correlationId: "WF-123ABC", summary: "done" });
    const stream = JSON.parse((await api("/api/platform-events?correlationId=WF-123ABC")).text).events;
    assert.deepEqual(stream.map((e) => e.id), [event.id]);
    assert.equal(JSON.parse((await api(`/api/platform-events/${event.id}`)).text).event.id, event.id);
    assert.equal((await api("/api/platform-events/EV-00000000-0000-0000-0000-000000000000")).status, 404);
    assert.equal(JSON.parse((await api(`/api/integrations/webhooks/${webhook.id}/rotate`, { method: "POST" })).text).secret.length, 43);

    pushed.length = 0;
    for (let i = 0; i < 50; i++) platformEvents.publish("test.burst", { i });
    const live = pushed.filter((m) => m.type === "platform.event");
    const perSecond = Object.values(Object.groupBy(live, (m) => Math.floor(m.at / 1000)));
    assert.ok(perSecond.every((list) => list.length <= 20), "at most 20 a second");
    assert.ok(live.length < 50);
    assert.deepEqual(Object.keys(live[0].event).sort(), ["correlationId", "id", "occurredAt", "source", "summary", "type"]);
  } finally {
    server.close();
  }
});
