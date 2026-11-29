// Admin › Communications (server/config.js's groups, server/routes/communications.js): each channel's settings default to
// what the deployment set, a saved value is in `config` from the start and the moment it is saved, what an administrator
// enters is checked, no secret is a setting or in anything the console reads, and the emails' footer stays the code's own
// words until an administrator writes others. Every file is a temporary one, and nothing reaches Azure, Infobip or a
// phone: the channels' sends and Communication Services are stubs.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = (name) => path.join(os.tmpdir(), `comms-${process.pid}-${name}.json`);
const FILES = { SETTINGS_FILE: tmp("settings"), ACCESS_FILE: tmp("access"), DIRECTORY_FILE: tmp("directory"), DIRECTORY_SNAPSHOT_FILE: tmp("snapshot"), INDUSTRY_FILE: tmp("industry"), PLATFORM_FILE: tmp("platform"), INTEGRATIONS_FILE: tmp("integrations") };
const SECRETS = { INFOBIP_API_KEY: "ib-key-never-shown-7f3a", INFOBIP_WEBHOOK_TOKEN: "ib-token-never-shown-91c2", SMS_MC_API_KEY: "mc-key-never-shown-55d0" };
const DEPLOYMENT = {
  ACS_ENDPOINT: "https://acs-test.europe.communication.azure.com",
  ACS_IMMUTABLE_ID: "00000000-1111-4222-8333-444444444444",
  ACS_CALLER_ID: "+18885551234",
  VOICELIVE_ENDPOINT: "https://ai-test.cognitiveservices.azure.com/",
  VOICELIVE_MODEL: "gpt-realtime-1.5",
  MAX_CALL_SECONDS: "900",
  EMAIL_SENDER: "DoNotReply@contoso.azurecomm.net",
  EMAIL_LIMIT_PER_MINUTE: "30",
  EMAIL_LIMIT_PER_HOUR: "100",
  INFOBIP_BASE_URL: "xyz.api.infobip.com",
  INFOBIP_SMS_SENDER: "97455509876",
  INFOBIP_WHATSAPP_SENDER: "+974 5550 1234",
  SMS_MC_FROM: "+12065550188",
};
for (const key of ["PUBLIC_HOSTNAME", "SMS_FROM", "SMS_COUNTRIES", "WHATSAPP_NUMBER", "WHATSAPP_PROVIDER", "WHATSAPP_CHANNEL_ID", "M365_MAILBOX", "DEMO_INBOX", "GRAPH_CLIENT_ID"]) delete process.env[key];
Object.assign(process.env, FILES, SECRETS, DEPLOYMENT, { EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" });
process.on("exit", () => {
  for (const f of Object.values(FILES)) fs.rmSync(f, { force: true });
});
// An administrator saved another caller ID before this start, and a damaged file holds a number in no form at all.
fs.writeFileSync(FILES.SETTINGS_FILE, JSON.stringify({ version: 1, groups: { "comms.voice": { values: { callerId: "+97444001234" }, updatedBy: "Admin" }, "comms.whatsapp": { values: { number: "call me" } } } }));

const { config, communications, onCommunications } = await import("../server/config.js");
const atStart = { callerId: config.acs.callerId, whatsappNumber: config.whatsapp.number };
const { settings } = await import("../server/settings.js");
const { access, readRuleFor, ruleFor } = await import("../server/access.js");
const { sms } = await import("../server/sms.js");
const { whatsapp } = await import("../server/whatsapp.js");
const { mailer, renderEmail } = await import("../server/mailer.js");
const { AGENTS } = await import("../server/personas.js");
const { callSettings } = await import("../server/call-settings.js");
const routes = await import("../server/routes/communications.js");
await settings.load();

// The channels, recorded: nothing is sent, and the audit trail is not written.
const sent = [];
access.audit = () => null;
sms.send = async (spec) => (sent.push({ channel: "sms", ...spec }), { id: "S-test", status: "sent" });
whatsapp.send = async (spec) => (sent.push({ channel: "whatsapp", ...spec }), { id: "W-test", status: "held", reason: "waiting for this number to write to the hotel" });
mailer.send = async (spec) => (sent.push({ channel: "email", ...spec }), { id: "M-test", status: "sent", deliveredTo: spec.to.realEmail });

// The routes as the app registers them, called the way Express calls them.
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
  await handlers.get(`${method} ${pathname}`)({ body, identity: { kind: "presenter", name: "Test Admin" } }, res);
  return res;
}
const defaults = (id) => Object.fromEntries(settings.group(id).fields.map((f) => [f.key, f.default]));
const refused = async (id, values, pattern) => {
  const error = await settings.save(id, values).then(() => null, (e) => e);
  assert.ok(error, `refused: ${id} ${JSON.stringify(values)}`);
  assert.equal(error.status, 400);
  assert.match(error.message, pattern);
};

test("each channel's settings default to what the deployment set; saved values are in config from the start", async () => {
  const resource = defaults("comms.acs");
  assert.equal(resource.endpoint, DEPLOYMENT.ACS_ENDPOINT);
  assert.equal(resource.immutableId, DEPLOYMENT.ACS_IMMUTABLE_ID);
  assert.equal(resource.resourceId, "");
  const voice = defaults("comms.voice");
  assert.equal(voice.callerId, DEPLOYMENT.ACS_CALLER_ID);
  assert.equal(voice.voiceLiveEndpoint, "https://ai-test.cognitiveservices.azure.com");
  assert.equal(voice.model, DEPLOYMENT.VOICELIVE_MODEL);
  assert.equal(voice.maxCallSeconds, 900);
  const texts = defaults("comms.sms");
  assert.deepEqual([texts.enabled, texts.provider, texts.from, texts.countries, texts.infobipSender, texts.mcFrom], [true, "auto", DEPLOYMENT.ACS_CALLER_ID, ["+1"], "+97455509876", DEPLOYMENT.SMS_MC_FROM], "the SMS number is the caller ID when SMS_FROM is not set, and a +1 number texts +1");
  const wa = defaults("comms.whatsapp");
  assert.deepEqual([wa.enabled, wa.provider, wa.number, wa.infobipSender], [true, "", DEPLOYMENT.ACS_CALLER_ID, "+97455501234"]);
  const email = defaults("comms.email");
  assert.deepEqual([email.enabled, email.sender, email.mailbox, email.limitPerMinute, email.limitPerHour], [true, DEPLOYMENT.EMAIL_SENDER, "", 30, 100]);
  assert.equal(defaults("comms.infobip").baseUrl, "https://xyz.api.infobip.com");
  // The saved caller ID was in config before any service started; the damaged WhatsApp number never was.
  assert.equal(atStart.callerId, "+97444001234");
  assert.equal(atStart.whatsappNumber, DEPLOYMENT.ACS_CALLER_ID);
  assert.equal(config.acs.callerId, "+97444001234");
  assert.equal(config.whatsapp.number, DEPLOYMENT.ACS_CALLER_ID);
  assert.deepEqual(settings.view({ admin: true }).groups.find((g) => g.id === "comms.voice").changed, ["callerId"]);
  // The rest is the deployment's own, in config's shapes.
  assert.equal(config.acs.endpoint, DEPLOYMENT.ACS_ENDPOINT);
  assert.equal(config.infobip.whatsappSender, "97455501234");
  assert.equal(config.sms.from, DEPLOYMENT.ACS_CALLER_ID);
  assert.equal(config.maxCallSeconds, 900);
  assert.equal(callSettings.view().delaySec, 6);
  // The damaged number is shown for an administrator to put right (a save checks every value); reset here.
  await settings.reset("comms.whatsapp");
});

test("a saved caller ID reaches config at once, and every service hears of it; back to the deployment's on reset", async () => {
  const heard = [];
  onCommunications(({ channel }) => heard.push(channel));
  await settings.save("comms.voice", { callerId: "+97444009999" }, { name: "Test Admin" });
  assert.equal(config.acs.callerId, "+97444009999");
  assert.deepEqual(heard, ["voice"]);
  // Another resource, with its own immutable ID; the pause before a queued call reaches the dialer and the consoles.
  const changed = new Promise((resolve) => callSettings.once("change", resolve));
  await settings.save("comms.acs", { endpoint: "https://acs-other.communication.azure.com/", immutableId: "99999999-1111-4222-8333-444444444444" });
  await settings.save("comms.voice", { callDelaySec: 20 });
  assert.equal(config.acs.endpoint, "https://acs-other.communication.azure.com");
  assert.equal(config.acs.immutableId, "99999999-1111-4222-8333-444444444444");
  assert.equal((await changed).delaySec, 20);
  assert.deepEqual(heard, ["voice", "acs", "voice"]);
  await settings.reset("comms.acs");
  await settings.reset("comms.voice");
  assert.equal(config.acs.callerId, DEPLOYMENT.ACS_CALLER_ID);
  assert.equal(config.acs.endpoint, DEPLOYMENT.ACS_ENDPOINT);
  assert.equal(callSettings.view().delaySec, 6);
});

test("what an administrator enters is checked: numbers, endpoints, addresses, and a channel switched on needs its sender", async () => {
  await refused("comms.voice", { callerId: "44001234" }, /Phone number calls come from: an international number in E\.164 form/);
  await refused("comms.voice", { callerId: "+974 4400 1234" }, /E\.164 form, without spaces/);
  await refused("comms.acs", { endpoint: "https://collector.example.com" }, /Endpoint: https:\/\/<resource>\.communication\.azure\.com/);
  await refused("comms.voice", { voiceLiveEndpoint: "http://ai-test.cognitiveservices.azure.com" }, /Azure AI Voice Live endpoint/);
  await refused("comms.acs", { endpoint: "https://acs-other.communication.azure.com" }, /acs-other is another Communication Services resource: enter its own immutable ID/);
  await refused("comms.acs", { immutableId: "" }, /cannot be empty while an endpoint is set/);
  await refused("comms.acs", { resourceId: "/subscriptions/x/resourceGroups/rg" }, /Resource ID: the resource's ID/);
  await refused("comms.acs", { resourceId: "/subscriptions/00000000-1111-4222-8333-444444444444/resourceGroups/rg-comms/providers/Microsoft.Communication/communicationServices/acs-other" }, /Endpoint: acs-test is not the endpoint of acs-other/);
  await refused("comms.events", { callsQueue: "https://collector.example.com/calls" }, /Incoming calls: a Storage queue's URL/);
  // Only Azure's own Storage hosts get the identity's tokens.
  await refused("comms.events", { callsQueue: "https://st1.queue.core.example.com/calls" }, /Incoming calls: a Storage queue's URL/);
  await refused("comms.events", { callsQueue: "https://st1.queue.core.windows.net/events", smsQueue: "https://st1.queue.core.windows.net/events/" }, /Each kind of event needs its own queue/);
  await refused("comms.sms", { from: "+0123" }, /ACS SMS number: an international number/);
  await refused("comms.sms", { countries: ["44"] }, /Countries the ACS number texts: 44 not a country code/);
  await refused("comms.sms", { from: "+447700900123" }, /needs the country code of \+447700900123/);
  await refused("comms.sms", { provider: "acs", from: "", mcFrom: "" }, /need the ACS SMS number/);
  await refused("comms.sms", { from: "", infobipSender: "", mcFrom: "" }, /Texts are on but have no number/);
  await refused("comms.whatsapp", { provider: "infobip", infobipSender: "" }, /The Infobip line needs its WhatsApp sender/);
  await refused("comms.whatsapp", { channelId: "not-a-guid" }, /ACS channel registration ID: the channel's registration ID, a GUID/);
  await refused("comms.email", { sender: "not an address" }, /ACS Email sender address: an email address/);
  await refused("comms.email", { sender: "", mailbox: "" }, /Email is on but has nothing to send from/);
  await refused("comms.email", { limitPerMinute: 50, limitPerHour: 40 }, /the hourly limit is at least the minute's/);
  await refused("comms.infobip", { baseUrl: "https://collector.example.com" }, /Infobip API base URL: the account's https:\/\/<id>\.api\.infobip\.com/);
  assert.equal(config.acs.callerId, DEPLOYMENT.ACS_CALLER_ID, "nothing of a refused save reaches config");
  // Switched off, a channel needs no sender; one that texts its own country is fine.
  await settings.save("comms.sms", { enabled: false, from: "" });
  await settings.save("comms.sms", { enabled: true, from: "+447700900123", countries: ["+44"] });
  assert.deepEqual([config.sms.from, config.sms.countries], ["+447700900123", ["+44"]]);
  await settings.reset("comms.sms");
});

test("a channel switched off sends nothing and offers no line; switched on again, its numbers are back", async () => {
  assert.equal(whatsapp.provider, "infobip");
  assert.equal(mailer.ready, true);
  await settings.save("comms.sms", { enabled: false });
  assert.deepEqual([config.sms.from, config.infobip.smsSender, config.sms.messagingConnect.from, config.sms.aiReplies], ["", "", "", "off"]);
  assert.deepEqual(sms.reach("+18885550000"), { ok: false, reason: "texts are switched off (Admin › Communications)" });
  await settings.save("comms.whatsapp", { enabled: false });
  assert.equal(whatsapp.provider, null);
  assert.equal(config.whatsapp.aiReplies, "off");
  await settings.save("comms.email", { enabled: false });
  assert.equal(mailer.ready, false);
  // Infobip only: the ACS number is not used for texts.
  await settings.save("comms.sms", { enabled: true, provider: "infobip" });
  assert.deepEqual([config.sms.from, config.infobip.smsSender], ["", "97455509876"]);
  for (const id of ["comms.sms", "comms.whatsapp", "comms.email"]) await settings.reset(id);
  assert.deepEqual([config.sms.from, config.infobip.smsSender, config.sms.aiReplies], [DEPLOYMENT.ACS_CALLER_ID, "97455509876", "known"]);
  assert.equal(whatsapp.provider, "infobip");
  assert.equal(mailer.ready, true);
});

test("no secret is a setting, and none is in what the console reads; only Global Administrators read the channels", () => {
  const view = settings.view({ admin: true });
  const json = JSON.stringify(view);
  for (const value of Object.values(SECRETS)) assert.ok(!json.includes(value), "a secret's value is never in the settings");
  const groups = view.groups.filter((g) => g.area === "Communications");
  assert.deepEqual(groups.map((g) => g.id), ["comms.acs", "comms.voice", "comms.sms", "comms.whatsapp", "comms.email", "comms.events", "comms.infobip"]);
  for (const f of groups.flatMap((g) => g.fields)) assert.doesNotMatch(f.key, /key|token|secret|password/i, `${f.key} is not a secret`);
  assert.equal(settings.view({ admin: false }).groups.some((g) => g.area === "Communications"), false);
  assert.ok(communications.voice.get().callerId);
});

test("the status route says whether each secret is in the deployment, never what it is; Global Administrators only", async () => {
  assert.equal(readRuleFor("/api/communications/status").permission, "integrations.manage");
  assert.equal(ruleFor("POST", "/api/communications/test").permission, "integrations.manage");
  const res = await call("GET", "/api/communications/status");
  const text = JSON.stringify(res.body);
  for (const value of Object.values(SECRETS)) assert.ok(!text.includes(value), "no secret's value in the status");
  const secrets = Object.fromEntries(res.body.channels.find((c) => c.key === "sms").secrets.map((s) => [s.name, s.present]));
  assert.deepEqual(secrets, { INFOBIP_API_KEY: true, INFOBIP_WEBHOOK_TOKEN: true, SMS_MC_API_KEY: true });
  for (const s of res.body.channels.flatMap((c) => c.secrets)) {
    assert.deepEqual(Object.keys(s).sort(), ["label", "name", "needed", "present", "source"]);
    assert.equal(typeof s.present, "boolean");
    assert.ok(["app", "deployment", "missing"].includes(s.source), "where it comes from: set in the app (Key Vault), the deployment's, or missing");
  }
  const token = config.infobip.webhookToken;
  config.infobip.webhookToken = "";
  try {
    const wa = (await call("GET", "/api/communications/status")).body.channels.find((c) => c.key === "whatsapp");
    assert.deepEqual(wa.secrets.find((s) => s.name === "INFOBIP_WEBHOOK_TOKEN"), { name: "INFOBIP_WEBHOOK_TOKEN", label: "Infobip webhook token (incoming messages, delivery reports)", present: false, needed: true, source: "missing" });
  } finally {
    config.infobip.webhookToken = token;
  }
  assert.deepEqual(res.body.channels.map((c) => [c.key, c.state]), [["voice", "attention"], ["sms", "attention"], ["whatsapp", "ready"], ["email", "ready"], ["infobip", "ready"]], "this copy is not the hosted app");
});

test("a test goes through the channel's own path, is refused while the channel cannot send, and has its own quota", async () => {
  // Texts go out from the hosted app only: this copy refuses before anything is sent.
  let r = await call("POST", "/api/communications/test", { channel: "sms", to: "+97433001234" });
  assert.equal(r.statusCode, 409);
  assert.match(r.body.error, /^Texts need the app's public address \(PUBLIC_HOSTNAME\)$/);
  // WhatsApp through its own send: held until the person writes (WhatsApp's 24-hour rule).
  r = await call("POST", "/api/communications/test", { channel: "whatsapp", to: "+974 3300 1234" });
  assert.deepEqual([r.statusCode, r.body.status, r.body.ok], [200, "held", null]);
  assert.equal(sent.at(-1).to, "+97433001234");
  assert.equal(sent.at(-1).author, "operator");
  assert.equal((await call("POST", "/api/communications/test", { channel: "whatsapp", to: "+12025550123" })).statusCode, 400, "a made-up demo number");
  assert.equal((await call("POST", "/api/communications/test", { channel: "whatsapp", to: "call me" })).statusCode, 400);
  await settings.save("comms.whatsapp", { enabled: false });
  r = await call("POST", "/api/communications/test", { channel: "whatsapp", to: "+97433001234" });
  assert.deepEqual([r.statusCode, r.body.error], [409, "WhatsApp is switched off"]);
  await settings.reset("comms.whatsapp");
  // Email: five tests in ten minutes, then the quota.
  assert.equal((await call("POST", "/api/communications/test", { channel: "email", to: "not an address" })).statusCode, 400);
  for (let i = 0; i < 5; i++) assert.equal((await call("POST", "/api/communications/test", { channel: "email", to: "it@contoso.example" })).body.ok, true);
  r = await call("POST", "/api/communications/test", { channel: "email", to: "it@contoso.example" });
  assert.equal(r.statusCode, 429);
  const emails = sent.filter((s) => s.channel === "email");
  assert.equal(emails.length, 5);
  assert.equal(emails[0].to.realEmail, "it@contoso.example");
  assert.equal(emails[0].kind, "test");
  assert.equal((await call("POST", "/api/communications/test", { channel: "fax" })).statusCode, 400);
});

test("calls: no test call rings anyone; the number is checked with Communication Services instead", async () => {
  const asked = [];
  routes.probe.token = async () => "token";
  routes.probe.fetch = async (url, init) => {
    asked.push({ url, auth: init.headers.Authorization });
    return new Response(JSON.stringify({ phoneNumber: DEPLOYMENT.ACS_CALLER_ID, countryCode: "US", phoneNumberType: "tollFree", capabilities: { calling: "inbound+outbound", sms: "outbound" } }), { status: 200, headers: { "content-type": "application/json" } });
  };
  let r = await call("POST", "/api/communications/test", { channel: "voice" });
  assert.equal(r.body.ok, true);
  assert.match(r.body.detail, /toll-free, US.*makes and takes calls and sends texts/);
  assert.deepEqual(asked, [{ url: `${DEPLOYMENT.ACS_ENDPOINT}/phoneNumbers/%2B18885551234?api-version=2025-06-01`, auth: "Bearer token" }]);
  routes.probe.fetch = async () => new Response(JSON.stringify({ error: { code: "NotFound" } }), { status: 404 });
  r = await call("POST", "/api/communications/test", { channel: "voice" });
  assert.equal(r.body.ok, false);
  assert.match(r.body.detail, /is not a number of acs-test\.europe\.communication\.azure\.com/);
  await settings.save("comms.voice", { callerId: "" });
  assert.equal((await call("POST", "/api/communications/test", { channel: "voice" })).statusCode, 409);
  await settings.reset("comms.voice");
});

// The emails' footer as the code wrote it before it was a setting (frozen here): until an administrator words it, it is this.
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const codeFooter = (a, reference = null) => ({
  html: `Sent by ${escapeHtml(a.name)} (${escapeHtml(a.title)}, ${escapeHtml(a.department)}), an AI agent of ${escapeHtml(config.hotel.name)}, West Bay, Doha, Qatar. Decisions with financial impact are approved by a person.${reference ? `<br>Reference ${escapeHtml(reference)}: please keep it in the subject when you reply.` : ""}</td></tr>`,
  text: `Sent by ${a.name} (${a.title}), an AI agent of ${config.hotel.name}.${reference ? `\nReference ${reference}: please keep it in the subject when you reply.` : ""}`,
});

test("the emails' footer: the code's own words until an administrator writes others, and everything in it escaped", async () => {
  const email = (reference = null, agentKey = "concierge") => renderEmail({ agentKey, heading: "Your stay", blocks: [{ type: "paragraph", text: "Hello" }], to: { name: "A guest" }, reference });
  const before = [email(), email("WF-1A2B3C")];
  assert.ok(before[0].html.includes(codeFooter(AGENTS.concierge).html));
  assert.ok(before[1].html.includes(codeFooter(AGENTS.concierge, "WF-1A2B3C").html));
  assert.ok(before[0].text.endsWith(codeFooter(AGENTS.concierge).text));
  assert.ok(before[1].text.endsWith(codeFooter(AGENTS.concierge, "WF-1A2B3C").text));
  // Another address and line, with markup and a line break: the words stay text, and so does every value.
  AGENTS.tester = { key: "tester", name: "Rana <i>& co</i>", title: "Tester", department: "QA", tone: "blue" };
  try {
    await settings.save("comms.email", { footer: "Sent by {{agent}} of {{organisation}}, <b>Lusail</b> & Marina\nCR 12345", footerReference: "Ref {{reference}}" });
    const custom = email("WF-1A2B3C", "tester");
    assert.ok(custom.html.includes(`Sent by Rana &lt;i&gt;&amp; co&lt;/i&gt; of ${escapeHtml(config.hotel.name)}, &lt;b&gt;Lusail&lt;/b&gt; &amp; Marina<br>CR 12345<br>Ref WF-1A2B3C</td></tr>`));
    assert.ok(custom.text.endsWith(`Sent by Rana <i>& co</i> of ${config.hotel.name}, <b>Lusail</b> & Marina\nCR 12345\nRef WF-1A2B3C`), "the plain-text copy carries it too");
    await settings.save("comms.email", { footerReference: "" });
    assert.ok(email("WF-1A2B3C", "tester").html.includes("CR 12345</td></tr>"), "an empty reference line adds none");
    await refused("comms.email", { footer: "Sent for {{organisation}}" }, /Footer: keep \{\{agent\}\}: every email says which AI agent sent it/);
    await refused("comms.email", { footer: "{{agent}} at {{site}}" }, /Footer: unknown placeholder \{\{site\}\}/);
    await refused("comms.email", { footerReference: "Please reply" }, /keep \{\{reference\}\} in it/);
  } finally {
    delete AGENTS.tester;
    await settings.reset("comms.email");
  }
  assert.deepEqual([email(), email("WF-1A2B3C")], before, "back to the code's footer, byte for byte");
});
