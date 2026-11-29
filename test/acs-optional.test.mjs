// Communication Services is optional (server/config.js): a deployment starts without ACS_ENDPOINT and connects its
// resource later in Admin › Communications. Until then everything that would use ACS says so and where to set it up;
// connected, it works at once, without a restart. A deployment in Azure Container Apps is the hosted app from the start,
// ACS or not. Nothing reaches Azure: no channel sends, and the processes that start the app only read its settings.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = (name) => path.join(os.tmpdir(), `acs-optional-${process.pid}-${name}.json`);
const FILES = { SETTINGS_FILE: tmp("settings"), ACCESS_FILE: tmp("access"), DIRECTORY_FILE: tmp("directory"), DIRECTORY_SNAPSHOT_FILE: tmp("snapshot"), INDUSTRY_FILE: tmp("industry"), PLATFORM_FILE: tmp("platform"), INTEGRATIONS_FILE: tmp("integrations") };
const ACS = ["ACS_ENDPOINT", "ACS_IMMUTABLE_ID", "ACS_RESOURCE_ID", "PUBLIC_HOSTNAME", "CONTAINER_APP_NAME", "INCOMING_CALLS_QUEUE", "SMS_EVENTS_QUEUE", "WHATSAPP_EVENTS_QUEUE", "EMAIL_EVENTS_QUEUE", "WHATSAPP_PROVIDER", "M365_MAILBOX", "INFOBIP_BASE_URL", "INFOBIP_API_KEY", "INFOBIP_SMS_SENDER", "INFOBIP_WHATSAPP_SENDER", "SMS_COUNTRIES"];
for (const key of ACS) delete process.env[key];
Object.assign(process.env, FILES, {
  ACS_CALLER_ID: "+18885551234",
  SMS_FROM: "+18885551234",
  WHATSAPP_NUMBER: "+18885551234",
  WHATSAPP_CHANNEL_ID: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
  EMAIL_SENDER: "DoNotReply@contoso.azurecomm.net",
  VOICELIVE_ENDPOINT: "https://ai-test.cognitiveservices.azure.com/",
  EMBEDDING_ENDPOINT: "https://ai.example.invalid",
  SEARCH_ENDPOINT: "https://search.example.invalid",
  CHAT_DEPLOYMENT: "",
});
process.on("exit", () => {
  for (const f of Object.values(FILES)) fs.rmSync(f, { force: true });
});

/** The app's settings as a fresh start reads them, in a process of its own: { endpoint, hosted } or how it failed. */
function start(env = {}) {
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", 'const { config } = await import("./server/config.js"); console.log(JSON.stringify({ endpoint: config.acs.endpoint, hosted: config.hosted }));'], {
    cwd: path.join(import.meta.dirname, ".."),
    env: { ...process.env, SETTINGS_FILE: tmp("start-settings"), ...env },
    encoding: "utf8",
    timeout: 60_000,
  });
  const line = child.stdout.trim().split("\n").at(-1);
  return child.status === 0 ? JSON.parse(line) : { failed: child.status, stderr: child.stderr.slice(-400) };
}

test("the app starts without Communication Services; in Container Apps it is the hosted app with or without it", () => {
  assert.deepEqual(start(), { endpoint: "", hosted: false });
  assert.deepEqual(start({ PUBLIC_HOSTNAME: "app.example.test" }), { endpoint: "", hosted: false }, "an address alone is a developer's copy");
  assert.deepEqual(start({ PUBLIC_HOSTNAME: "app.example.test", CONTAINER_APP_NAME: "ai-workforce" }), { endpoint: "", hosted: true });
  // A resource connected in Admin › Communications counts like the deployment's immutable ID.
  fs.writeFileSync(tmp("start-settings"), JSON.stringify({ version: 1, groups: { "comms.acs": { values: { endpoint: "https://acs-later.communication.azure.com", immutableId: "00000000-1111-4222-8333-444444444444" } } } }));
  try {
    assert.deepEqual(start({ PUBLIC_HOSTNAME: "app.example.test" }), { endpoint: "https://acs-later.communication.azure.com", hosted: true });
  } finally {
    fs.rmSync(tmp("start-settings"), { force: true });
  }
});

const { ACS_SETUP, acsMissing, config } = await import("../server/config.js");
const { settings } = await import("../server/settings.js");
const { access } = await import("../server/access.js");
const { sms } = await import("../server/sms.js");
const { whatsapp } = await import("../server/whatsapp.js");
const { mailer } = await import("../server/mailer.js");
const { AcsLeg } = await import("../server/acs-leg.js");
const routes = await import("../server/routes/communications.js");
await settings.load();
access.audit = () => null;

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
async function call(method, pathname, body) {
  const res = { statusCode: 200, body: undefined, set: () => res, status: (code) => ((res.statusCode = code), res), json: (value) => ((res.body = value), res) };
  await handlers.get(`${method} ${pathname}`)({ body, query: {}, identity: { kind: "presenter", name: "Test Admin" } }, res);
  return res;
}
const SETUP = /Set up Azure Communication Services in Admin › Communications/;

test("without a resource, calls, texts, ACS WhatsApp and ACS Email say why, and where to set it up", async () => {
  assert.equal(config.acs.endpoint, "");
  assert.match(acsMissing(), SETUP);
  assert.equal(ACS_SETUP, "Set up Azure Communication Services in Admin › Communications");
  const reach = sms.reach("+18885550100");
  assert.equal(reach.ok, false);
  assert.match(reach.reason, SETUP);
  assert.equal(whatsapp.provider, null, "the ACS channel can't send without the resource");
  assert.equal(mailer.ready, false, "an ACS Email sender can't send without the resource");
  const leg = new AcsLeg("test");
  await assert.rejects(leg.dial("+18885550100"), SETUP);
  leg.close();
  const status = (await call("GET", "/api/communications/status")).body.channels;
  const of = (key) => status.find((c) => c.key === key);
  assert.deepEqual([of("voice").state, of("voice").summary], ["unset", "No Communication Services resource yet: connect one above"]);
  assert.match(of("sms").summary, /The ACS number needs the Communication Services resource: set up azure communication services/i);
  assert.match(of("whatsapp").summary, /The ACS channel needs the Communication Services resource/);
  assert.match(of("email").summary, /DoNotReply@contoso\.azurecomm\.net sends through ACS Email, which needs the Communication Services resource/);
  const r = await call("POST", "/api/communications/test", { channel: "voice" });
  assert.deepEqual([r.statusCode, r.body.error], [409, ACS_SETUP]);
});

test("a resource connected in the app applies at once: no restart", async () => {
  await settings.save("comms.acs", { endpoint: "https://acs-later.communication.azure.com/", immutableId: "00000000-1111-4222-8333-444444444444" });
  assert.equal(config.acs.endpoint, "https://acs-later.communication.azure.com");
  assert.deepEqual(sms.reach("+18885550100"), { ok: true, via: "acs" });
  assert.equal(whatsapp.provider, "acs");
  assert.equal(mailer.ready, true);
  assert.equal((await call("GET", "/api/communications/status")).body.channels.find((c) => c.key === "voice").test.available, true);
  // Disconnected again (both left empty): back to saying why.
  await settings.save("comms.acs", { endpoint: "", immutableId: "" });
  assert.equal(whatsapp.provider, null);
  await settings.reset("comms.acs");
});
