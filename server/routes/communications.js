import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { access, addRules } from "../access.js";
import { areaCodes, countries, localities, offerings, onNumbersChanged, purchase, release, search } from "../acs-numbers.js";
import { accessCheck, addDomain, addSender, API, createEvents, createService, DOCS, emailView, eventsView, explain, findByEndpoint, forgetPermissions, identity as azureIdentity, linkDomain, listNumbers, listResources, parseStorageId, probe, readResource, roleAdvice, ROUTES, verifyDomain, whatsappTemplates } from "../acs-setup.js";
import { callSettings } from "../call-settings.js";
import { ACS_SETUP, communications, config, onCommunications } from "../config.js";
import { inbound } from "../inbound.js";
import { inbox } from "../inbox.js";
import { infobip } from "../infobip.js";
import { mailer } from "../mailer.js";
import { secretSource } from "../secrets.js";
import { settings } from "../settings.js";
import { sms } from "../sms.js";
import { toE164, whatsapp } from "../whatsapp.js";

/**
 * Admin › Communications: Azure Communication Services set up end to end from the app (server/acs-setup.js): the
 * resource, the identity's access, the phone numbers, the email domains and senders, the Event Grid routes of incoming
 * events and the WhatsApp templates, with a checklist read live from Azure. And for each channel how it stands, what it
 * reaches Azure with (the app's own identity), whether the keys it needs are set (in the app's Key Vault or the deployment; present or missing:
 * never their values) and a test through its own sending path. The settings are server/config.js's groups.
 */

export { probe };

addRules({
  changing: [
    ["POST", /^\/api\/communications\/test$/, "integrations.manage", "Communications: send a test (an SMS, a WhatsApp message or an email), or check the phone number"],
    ["POST", /^\/api\/communications\/resource\/(inspect|connect)$/, "*", "Communications: check a Communication Services resource with the app's identity, or connect the app to it (Global Administrator only)"],
    ["POST", /^\/api\/communications\/numbers\/use$/, "*", "Communications: choose the resource's numbers for calls, texts and WhatsApp (Global Administrator only)"],
    ["POST", /^\/api\/communications\/numbers\/(search|purchase|release)$/, "*", "Communications: search, buy and release the resource's phone numbers in Azure (Global Administrator only)"],
    ["POST", /^\/api\/communications\/email\/(link|sender|verify|domain|service)$/, "*", "Communications: email domains and sender addresses in Azure (Global Administrator only)"],
    ["POST", /^\/api\/communications\/events\/create$/, "*", "Communications: create the queues and Event Grid routes of incoming events in Azure (Global Administrator only)"],
  ],
  reads: [
    [/^\/api\/communications\/status$/, "integrations.manage", "Communications: each channel's status (its secrets as present or missing only)"],
    [/^\/api\/communications\/(setup|resources|events)$/, "integrations.manage", "Communications: the Communication Services setup as Azure reports it"],
    [/^\/api\/communications\/numbers\/(countries|offerings|localities|area-codes)$/, "*", "Communications: the phone numbers Communication Services sells, their types and prices (Global Administrator only)"],
  ],
});

const EMAIL = /^[^\s@<>()",;:]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
// NANP numbers 555-0100 to 555-0199 are reserved for fiction: the demo's made-up numbers.
const FICTIONAL = /^\+1\d{3}55501\d{2}$/;
// Tests are few on top of each channel's own limits: five a channel in ten minutes, whoever sends them.
const TESTS = { max: 5, windowMs: 10 * 60_000 };
const NAMES = { voice: "Voice calls", sms: "SMS", whatsapp: "WhatsApp", email: "Email" };
const REPLY = { known: "People on file", all: "Anyone", off: "Nobody (people answer)" };
const CALLS = { "inbound+outbound": "makes and takes calls", outbound: "makes calls", inbound: "takes calls only", none: "no calls" };
const TEXTS = { "inbound+outbound": "sends and receives texts", outbound: "sends texts", inbound: "receives texts only", none: "no texts" };
const NUMBER_TYPE = { geographic: "local", tollFree: "toll-free", mobile: "mobile" };
const SENT = new Set(["sent", "delivered", "queued"]);
// The setup read from Azure is kept this long (Check again reads it at once).
const SETUP_MS = 30_000;
const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const isSet = (value) => Boolean(String(value ?? "").trim());
const lower = (value) => String(value ?? "").toLowerCase();
const host = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return String(url ?? "") || null;
  }
};
/** A secret a channel needs: whether it is set and where it comes from (set in the app, the deployment's, missing), never what it is. */
const secret = (name, label, value, needed) => ({ name, label, present: isSet(value), needed: Boolean(needed), source: isSet(value) ? secretSource(name) : "missing" });

/** The identity every channel reaches Azure and Microsoft 365 with: the app's own, no keys. */
const identityName = () => (config.hosted ? "The app's managed identity" : "The Azure sign-in on this computer");
function identity() {
  return { kind: config.hosted ? "managed identity" : "the Azure sign-in on this computer", clientId: process.env.AZURE_CLIENT_ID?.trim() || null, tenantId: config.tenantId ?? null };
}

function voiceStatus() {
  const { callerId, endpoint, immutableId } = config.acs;
  const line = inbound.status;
  return {
    key: "voice",
    title: NAMES.voice,
    state: !endpoint || !callerId ? "unset" : config.hosted && immutableId ? "ready" : "attention",
    summary: !endpoint
      ? "No Communication Services resource yet: connect one above"
      : !callerId
        ? "No phone number yet: the agents' calls are AI rehearsals"
        : !config.hosted
          ? `Calls from ${callerId} need the app's public address (PUBLIC_HOSTNAME)`
          : !immutableId
            ? "No resource immutable ID: the calls' events and audio cannot be verified"
            : `Calls come from ${callerId}`,
    facts: [
      ["Phone number", callerId || "None yet"],
      ["Communication Services", endpoint ? host(endpoint) : "Not connected"],
      ["Incoming calls", !line.enabled ? "No incoming-calls queue (Incoming events, above)" : line.listening ? "The AI concierge answers them" : `Not answered yet${line.error ? `: ${line.error}` : ""}`],
      ["Mission calls ring", callSettings.view().mode === "phone" ? "People's own phones" : "AI stand-ins (rehearsals)"],
      ["Voice Live", `${host(config.voiceLive.endpoint)} · ${config.voiceLive.model}`],
    ],
    identity: `${identityName()}: Contributor on the Communication Services resource and Cognitive Services User on the AI resource, no keys`,
    secrets: [],
    test: { kind: "check", label: "Check the number", available: Boolean(endpoint && callerId), reason: !endpoint ? ACS_SETUP : callerId ? null : "Choose the phone number first (Phone numbers, above)" },
  };
}

function smsStatus() {
  const on = config.sms.enabled !== false;
  const saved = communications.sms.get();
  const mc = config.sms.messagingConnect;
  const acs = Boolean(config.acs.endpoint);
  const lines = [acs && config.sms.from && `ACS (${config.sms.from})`, infobip.smsAvailable && `Infobip (${infobip.smsSender})`, acs && mc.from && isSet(mc.apiKey) && `Messaging Connect (${mc.from})`].filter(Boolean);
  const wantsInfobip = on && saved.provider !== "acs" && isSet(saved.infobipSender);
  const wantsMc = on && saved.provider !== "infobip" && isSet(saved.mcFrom);
  const waitsForAcs = on && !acs && Boolean(config.sms.from || mc.from);
  return {
    key: "sms",
    title: NAMES.sms,
    state: !on ? "off" : !lines.length ? (wantsInfobip || wantsMc || waitsForAcs ? "attention" : "unset") : !config.hosted || (wantsInfobip && !infobip.smsAvailable) ? "attention" : "ready",
    summary: !on
      ? "Switched off: nobody is texted"
      : !lines.length
        ? waitsForAcs
          ? `The ACS number needs the Communication Services resource: ${ACS_SETUP.toLowerCase()}`
          : wantsInfobip || wantsMc
            ? "The numbers set need their partner's account and its API key (set it on this card)"
            : "No number to text from yet"
        : !config.hosted
          ? "Texts need the app's public address (PUBLIC_HOSTNAME)"
          : `Texts go out through ${lines.join(" and ")}`,
    facts: [
      ["ACS number", config.sms.from || "—"],
      ["The ACS number texts", !config.sms.from ? "—" : config.sms.countries.length ? config.sms.countries.join(", ") : "Every number is tried"],
      ["Infobip number", infobip.smsSender ?? (wantsInfobip ? `${saved.infobipSender} (not connected)` : "—")],
      ["Messaging Connect", mc.from ? `${mc.from} · ${mc.partner}` : "—"],
      ["Incoming texts", sms.status.listening ? "Received" : (sms.status.error ?? "—")],
      ["Opt-outs", "STOP, UNSUBSCRIBE and the like stop texts to that number until it sends START"],
      ["The AI concierge answers", REPLY[config.sms.aiReplies] ?? config.sms.aiReplies],
    ],
    identity: "ACS: the app's identity, no keys. Infobip and Messaging Connect: their API keys, set here (kept in Key Vault) or in the deployment",
    secrets: [
      secret("INFOBIP_API_KEY", "Infobip API key", config.infobip.apiKey, wantsInfobip),
      secret("INFOBIP_WEBHOOK_TOKEN", "Infobip webhook token (delivery reports, incoming texts)", config.infobip.webhookToken, wantsInfobip),
      secret("SMS_MC_API_KEY", "Messaging Connect API key", mc.apiKey, wantsMc),
    ],
    test: { kind: "send", input: "phone", label: "Send a test text", available: on && lines.length > 0 && config.hosted, reason: !on ? "Texts are switched off" : !lines.length ? (waitsForAcs ? ACS_SETUP : "Set a number to text from first") : config.hosted ? null : "Texts need the app's public address (PUBLIC_HOSTNAME)" },
  };
}

function whatsappStatus() {
  const on = config.whatsapp.enabled !== false;
  const saved = communications.whatsapp.get();
  const line = whatsapp.provider;
  const wantsInfobip = on && isSet(saved.infobipSender);
  const acs = Boolean(config.acs.endpoint);
  const waitsForAcs = on && !whatsapp.channelId && isSet(config.whatsapp.number);
  const incoming = line === "infobip" ? (isSet(config.infobip.webhookToken) ? "On the Infobip webhook" : "Not received: no Infobip webhook token set") : whatsapp.status.listening ? "Received (Event Grid)" : (whatsapp.status.error ?? "—");
  return {
    key: "whatsapp",
    title: NAMES.whatsapp,
    state: !on ? "off" : line ? "ready" : waitsForAcs || wantsInfobip || (whatsapp.channelId && !acs) ? "attention" : "unset",
    summary: !on
      ? "Switched off: no WhatsApp message goes out"
      : line
        ? `The organisation answers on ${line === "infobip" ? `Infobip (${infobip.sender})` : `ACS (${config.whatsapp.number || "its WhatsApp number"})`}`
        : whatsapp.channelId && !acs
          ? `The ACS channel needs the Communication Services resource: ${ACS_SETUP.toLowerCase()}`
          : waitsForAcs
            ? `Waiting for the first WhatsApp message to ${config.whatsapp.number}: it connects the ACS line`
            : wantsInfobip
              ? "The Infobip sender needs the Infobip account and its API key (set them on the Infobip card)"
              : "No WhatsApp number yet",
    facts: [
      ["ACS number", config.whatsapp.number || "—"],
      ["ACS channel", whatsapp.channelId ? `${whatsapp.channelId}${whatsapp.settings.channelSource === "learned" ? " (learned from a message)" : ""}` : "—"],
      ["Template after 24 hours", config.whatsapp.template || "None: updates wait until the person writes"],
      ["Infobip sender", infobip.sender ?? (wantsInfobip ? `${saved.infobipSender} (not connected)` : "—")],
      ["Incoming messages", incoming],
      ["The AI concierge answers", REPLY[config.whatsapp.aiReplies] ?? config.whatsapp.aiReplies],
    ],
    identity: "ACS: the app's identity, no keys. Infobip: its API key, set here (kept in Key Vault) or in the deployment",
    secrets: [
      secret("INFOBIP_API_KEY", "Infobip API key", config.infobip.apiKey, wantsInfobip),
      secret("INFOBIP_WEBHOOK_TOKEN", "Infobip webhook token (incoming messages, delivery reports)", config.infobip.webhookToken, wantsInfobip),
    ],
    test: { kind: "send", input: "phone", label: "Send a test message", available: on && Boolean(line), reason: !on ? "WhatsApp is switched off" : line ? null : whatsapp.channelId && !acs ? ACS_SETUP : "No WhatsApp line is connected yet" },
  };
}

function emailStatus() {
  const on = config.email.enabled !== false;
  const { sender, mailbox } = config.email;
  const exchange = mailer.exchange();
  const reports = mailer.reports();
  const waitsForAcs = on && !mailbox && isSet(sender) && !config.acs.endpoint;
  // Off a hosted app the mailbox is reached with an app registration and its certificate (server/graph.js).
  const graphApp = !config.hosted && isSet(process.env.GRAPH_CLIENT_ID);
  const certificate = process.env.GRAPH_CERTIFICATE_PATH?.trim() || path.join(os.homedir(), ".ai-workforce", "graph-mail.pem");
  return {
    key: "email",
    title: NAMES.email,
    state: !on ? "off" : waitsForAcs ? "attention" : !mailer.ready ? "unset" : mailbox && exchange.state !== "ready" ? "attention" : "ready",
    summary: !on
      ? "Switched off: no email goes out and no mailbox is read"
      : waitsForAcs
        ? `${sender} sends through ACS Email, which needs the Communication Services resource: ${ACS_SETUP.toLowerCase()}`
        : !mailer.ready
          ? "Nothing to send from yet"
          : !mailbox
            ? `Emails go out from ${sender} (ACS Email)`
            : exchange.state === "ready"
              ? `Emails go out from ${mailbox} (Exchange Online)`
              : exchange.state === "checking"
                ? `Checking that Exchange Online lets the app send from ${mailbox}`
                : `Exchange Online does not let the app send from ${mailbox} yet: emails wait in the outbox`,
    facts: [
      ["Sends with", !mailer.ready ? "—" : mailbox ? "Exchange Online (Microsoft Graph)" : "ACS Email"],
      ["From", mailbox || sender || "—"],
      ["The mailbox", inbox.status().text],
      ["Delivery reports", mailbox ? "Exchange Online keeps them in the mailbox" : !reports.queue ? "Not read (no email events queue)" : reports.listening ? "Read (Event Grid)" : (reports.error ?? "Not read yet")],
      ["Sending limit", mailbox ? `${config.email.exchangeLimitPerMinute} a minute, ${config.email.exchangeLimitPerHour} an hour` : `${config.email.limitPerMinute} a minute, ${config.email.limitPerHour} an hour`],
      ["Waiting in the outbox", String(mailer.quota().queued)],
    ],
    identity: !mailbox ? "ACS Email: the app's identity, no keys" : graphApp ? "The app registration GRAPH_CLIENT_ID with its certificate (this computer)" : `${identityName()}: Exchange Online allows it on the mailbox only, no password`,
    secrets: graphApp ? [{ name: "GRAPH_CERTIFICATE_PATH", label: "The app registration's certificate", present: existsSync(certificate), needed: isSet(mailbox) }] : [],
    test: { kind: "send", input: "email", label: "Send a test email", available: on && mailer.ready, reason: !on ? "Email is switched off" : waitsForAcs ? ACS_SETUP : mailer.ready ? null : "Set the sender address or the mailbox first" },
  };
}

function infobipStatus() {
  const { baseUrl, apiKey, webhookToken, forwarding } = config.infobip;
  const used = isSet(communications.sms.get().infobipSender) || isSet(communications.whatsapp.get().infobipSender);
  return {
    key: "infobip",
    title: "Infobip",
    state: !baseUrl ? (used ? "attention" : "unset") : isSet(apiKey) ? "ready" : "attention",
    summary: !baseUrl ? (used ? "A sender is set, but not the Infobip account's base URL" : "Not used") : isSet(apiKey) ? `The account at ${host(baseUrl)}` : "The Infobip API key is not set yet",
    facts: [
      ["Base URL", baseUrl ? host(baseUrl) : "—"],
      ["Senders forward to this app", !forwarding ? "Off" : config.hosted ? "Set up by the app" : "Needs the app's public address (PUBLIC_HOSTNAME)"],
      ["Webhooks", config.hosted ? `https://${config.callbackHost}/api/whatsapp/infobip and /api/sms/infobip` : "/api/whatsapp/infobip and /api/sms/infobip on the app's public address"],
    ],
    identity: "Its API key, sent to infobip.com only",
    secrets: [secret("INFOBIP_API_KEY", "Infobip API key", apiKey, used), secret("INFOBIP_WEBHOOK_TOKEN", "Infobip webhook token", webhookToken, used)],
    test: null,
  };
}

/** Every channel's status, for Admin › Communications. */
export function communicationsStatus() {
  return { identity: identity(), hosted: config.hosted, channels: [voiceStatus(), smsStatus(), whatsappStatus(), emailStatus(), infobipStatus()] };
}

const tests = new Map();
function takeTest(channel) {
  const now = Date.now();
  const recent = (tests.get(channel) ?? []).filter((at) => now - at < TESTS.windowMs);
  if (recent.length >= TESTS.max) {
    const minutes = Math.max(1, Math.ceil((recent[0] + TESTS.windowMs - now) / 60_000));
    throw bad(`${TESTS.max} tests of ${NAMES[channel]} in ten minutes: try again in ${minutes} minute${minutes === 1 ? "" : "s"}`, 429);
  }
  tests.set(channel, [...recent, now]);
}

/** What a channel did with the test: its record's status and reason. */
function outcome(record, to) {
  const status = record?.status ?? "failed";
  const reason = record?.reason ?? null;
  if (status === "queued") return { ok: true, status, detail: `In the outbox${reason ? ` (${reason})` : ""}: it goes out to ${to} by itself, within the sending limit`, ref: record.id };
  const what = { sent: "Sent", delivered: "Delivered", held: "Held" }[status] ?? "Not sent";
  return { ok: status === "held" ? null : SENT.has(status), status, detail: reason ? `${what}: ${reason}` : `${what} to ${to}`, ref: record?.id ?? null };
}

/** The phone number calls come from, as Communication Services knows it: whether it is the resource's, and what it can do. */
async function checkNumber(number) {
  const resource = host(config.acs.endpoint);
  let token;
  try {
    token = await probe.token("https://communication.azure.com/.default");
  } catch (error) {
    return { ok: false, status: "no-identity", detail: `The app could not sign in to Azure for Communication Services: ${String(error.message).slice(0, 160)}` };
  }
  let response;
  try {
    response = await probe.fetch(`${config.acs.endpoint.replace(/\/+$/, "")}/phoneNumbers/${encodeURIComponent(number)}?api-version=${API.phoneNumbers}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) });
  } catch (error) {
    return { ok: false, status: "unreachable", detail: `${resource} could not be reached: ${String(error.message).slice(0, 160)}` };
  }
  const body = await response.json().catch(() => ({}));
  if (response.status === 404) return { ok: false, status: "not-found", detail: `${number} is not a number of ${resource}: buy it for the resource (Phone numbers), or choose one of its numbers` };
  if (response.status === 401 || response.status === 403) return { ok: false, status: "denied", detail: `The app's identity may not read the resource's numbers (HTTP ${response.status}): give it Contributor on the Communication Services resource` };
  if (!response.ok) return { ok: false, status: "failed", detail: `Communication Services answered HTTP ${response.status}${body?.error?.message ? `: ${String(body.error.message).slice(0, 160)}` : ""}` };
  const calling = body.capabilities?.calling ?? "none";
  const texting = body.capabilities?.sms ?? "none";
  const places = /outbound/.test(calling);
  const kind = [NUMBER_TYPE[body.phoneNumberType], body.countryCode].filter(Boolean).join(", ");
  const inbound = !/inbound/.test(calling) ? " It can't take calls, so nobody can call it back." : !config.inbound.eventsQueue && config.hosted ? " Calls to it are not answered yet: no incoming-calls queue (Incoming events)." : "";
  return { ok: places, status: places ? "ready" : "no-calls", detail: `${number}${kind ? ` (${kind})` : ""} is the resource's: it ${CALLS[calling] ?? calling} and ${TEXTS[texting] ?? texting}${places ? "" : ", so the agents cannot call from it"}.${inbound}`.replace(/\.\.$/, "."), capabilities: { calling, sms: texting } };
}

/**
 * A test from Admin › Communications: an SMS or a WhatsApp message to a number, an email to an address, each through the
 * channel's own sending path; for calls, a check of the number (a test call would ring a phone with an agent on it).
 * Refused while the channel cannot send, and beyond the tests' own quota.
 */
export async function sendTest({ channel, to } = {}, who = null) {
  if (!Object.hasOwn(NAMES, channel)) throw bad("Choose the channel to test: voice, sms, whatsapp or email");
  const { test } = communicationsStatus().channels.find((c) => c.key === channel);
  if (!test.available) throw bad(test.reason, 409);
  let target = null;
  if (channel === "sms" || channel === "whatsapp") {
    target = toE164(to);
    if (!target) throw bad("Enter the mobile number in international form, e.g. +97433001234");
    if (FICTIONAL.test(target)) throw bad("That is a made-up demo number (555-01xx): enter a real mobile number");
    const reach = channel === "sms" ? sms.reach(target) : { ok: true };
    if (!reach.ok) throw bad(`Not sent: ${reach.reason}`, 409);
  } else if (channel === "email") {
    target = String(to ?? "").trim();
    if (!EMAIL.test(target) || target.length > 254) throw bad("Enter an email address");
  }
  takeTest(channel);
  const by = who?.name ? `, sent by ${who.name}` : "";
  // Plain characters only: a text stays one GSM-7 message.
  const text = `${config.hotel.brand || config.hotel.name}: a test message from Admin > Communications${by}. No reply needed.`;
  let result;
  if (channel === "voice") result = await checkNumber(config.acs.callerId);
  else if (channel === "sms") result = outcome(await sms.send({ to: target, text, kind: "test", author: "operator" }), target);
  else if (channel === "whatsapp") result = outcome(await whatsapp.send({ to: target, text, kind: "test", author: "operator" }), target);
  else {
    const from = config.email.mailbox || config.email.sender;
    const blocks = [
      { type: "paragraph", text: `This email shows that the agents' emails reach ${target}${by}. No reply needed.` },
      { type: "facts", rows: [["Sent with", config.email.mailbox ? "Exchange Online (Microsoft Graph)" : "Azure Communication Services Email"], ["From", from]] },
    ];
    result = outcome(await mailer.send({ agentKey: null, to: { key: null, name: target, email: target, realEmail: target }, kind: "test", subject: `Test email from ${config.hotel.product}`, heading: "A test from Admin › Communications", blocks }), target);
  }
  access.audit(who ?? { kind: "system", name: "Admin" }, { category: "settings", action: channel === "voice" ? "Checked the phone number calls come from" : `Sent a test ${{ sms: "text", whatsapp: "WhatsApp message", email: "email" }[channel]}`, target: "Communications", detail: `${target ?? config.acs.callerId} · ${result.status}` });
  return { channel, ...result };
}

// ---------- the setup, read live from Azure ----------

/** The queues set in the app (Incoming events), whether or not this copy reads them. */
const queuesSet = () => {
  const v = communications.events.get();
  return Object.fromEntries(ROUTES.map((r) => [r.key, v[r.setting] ?? ""]));
};

/** The resource the app runs with: by its saved ID, else found by its endpoint among those the identity can read. */
async function currentResource() {
  const { resourceId, endpoint } = config.acs;
  if (resourceId) {
    try {
      return { resource: await readResource(resourceId), source: "saved", error: null };
    } catch (error) {
      return { resource: null, source: "saved", error: error.message };
    }
  }
  if (!endpoint) return { resource: null, source: null, error: null };
  try {
    const found = await findByEndpoint(endpoint);
    return found ? { resource: found, source: "endpoint", error: null } : { resource: null, source: "endpoint", error: `The app's identity can't see the resource behind ${host(endpoint)} in Azure: give it Reader (or Contributor) on the resource, or enter its resource ID` };
  } catch (error) {
    return { resource: null, source: "endpoint", error: explain(error, "list the Communication Services resources") };
  }
}

async function resourceOrRefuse() {
  const { resource, error } = await currentResource();
  if (!resource) throw bad(error ?? `Connect the Communication Services resource first (${ACS_SETUP})`, 409);
  return resource;
}

const item = (key, label, state, detail, fix) => ({ key, label, state, detail, fix });

/** One kind of incoming event in the checklist: its route in Azure, the app's access to its queue, and its reader here. */
function routeItem(key, label, events, reader, { needed = true } = {}) {
  const route = events?.routes?.find((r) => r.key === key);
  if (!config.acs.endpoint) return item(key, label, "todo", "Connect the resource first: the routes are read through it", "comms-resource");
  if (!events || events.error) return item(key, label, "unknown", events?.error ?? "The app can't read the resource in Azure: the routes show once it can", "comms-events");
  if (!route?.queue) return item(key, label, needed ? "todo" : "off", needed ? "No queue set: create the route in Incoming events" : "Not set up (optional)", "comms-events");
  const where = `${route.queue.account}/${route.queue.queue}`;
  if (route.state === "no-topic") return item(key, label, "bad", "The resource has no Event Grid system topic yet", "comms-events");
  if (route.state === "missing") return item(key, label, "bad", `No Event Grid subscription delivers these events to ${where}`, "comms-events");
  if (route.state === "partial") return item(key, label, "bad", `${where} misses ${route.missingTypes.map((t) => t.split(".").pop()).join(", ")}`, "comms-events");
  if (route.state === "failed") return item(key, label, "bad", `The Event Grid subscription to ${where} failed to provision`, "comms-events");
  if (!route.read?.ok) return item(key, label, "bad", route.read?.detail ?? `The app can't read ${where}`, "comms-events");
  if (route.roles.topic === false) return item(key, label, "bad", `The system topic may not put messages on ${where} (${"Storage Queue Data Message Sender"})`, "comms-events");
  if (!config.hosted) return item(key, label, "ok", `Routed to ${where}; reading it needs the app's public address (PUBLIC_HOSTNAME)`, "comms-events");
  if (reader?.error) return item(key, label, "warn", `Routed to ${where}, but: ${reader.error}`, "comms-events");
  return item(key, label, route.state === "creating" ? "warn" : "ok", route.state === "creating" ? `Azure is creating the route to ${where}` : `Routed to ${where}${reader?.listening ? " and read" : ""}`, "comms-events");
}

/** The setup checklist: each step read live, with where to fix it. */
function checklist({ resource, resourceError, mismatch, access: reach, numbers, email, events, templates }) {
  const endpoint = config.acs.endpoint;
  const items = [];
  items.push(
    !endpoint
      ? item("resource", "Communication Services resource connected", "todo", "Not connected yet: choose the resource", "comms-resource")
      : mismatch.length
        ? item("resource", "Communication Services resource connected", "bad", mismatch[0], "comms-resource")
        : resource
          ? item("resource", "Communication Services resource connected", "ok", `${resource.name} · ${host(endpoint)} · data in ${resource.dataLocation || "—"}`, "comms-resource")
          : item("resource", "Communication Services resource connected", "warn", resourceError ?? `${host(endpoint)}: the app can't read the resource in Azure`, "comms-resource"),
  );
  items.push(!endpoint ? item("access", "The app's identity can use it", "todo", "Connect the resource first", "comms-resource") : reach?.ok ? item("access", "The app's identity can use it", "ok", reach.detail, "comms-roles") : item("access", "The app's identity can use it", "bad", reach?.detail ?? "Not checked", "comms-roles"));
  const callerId = config.acs.callerId;
  const own = numbers?.find((n) => n.number === callerId);
  items.push(
    !endpoint
      ? item("number", "A phone number for calls", "todo", "Connect the resource first", "comms-numbers")
      : !callerId
        ? item("number", "A phone number for calls", "todo", numbers?.length ? "Choose one of the resource's numbers" : "The resource has no phone number yet: add one (Phone numbers › Add a number)", "comms-numbers")
        : !numbers
          ? item("number", "A phone number for calls", "unknown", `${callerId}: the app can't read the resource's numbers to check it`, "comms-numbers")
          : !own
            ? item("number", "A phone number for calls", "bad", `${callerId} is not one of the resource's numbers`, "comms-numbers")
            : !/outbound/.test(own.calling)
              ? item("number", "A phone number for calls", "bad", `${callerId} can't place calls`, "comms-numbers")
              : item("number", "A phone number for calls", "ok", `${callerId} · ${NUMBER_TYPE[own.type] ?? own.type ?? ""} · ${own.country ?? ""}`, "comms-numbers"),
  );
  items.push(routeItem("calls", "Incoming calls reach the app", events, inbound.status));
  // SMS: the ACS number (with its route for replies and delivery reports) or Infobip.
  const smsOn = config.sms.enabled !== false;
  const from = config.sms.from;
  const smsNumber = numbers?.find((n) => n.number === from);
  const smsRoute = routeItem("sms", "SMS", events, sms.status);
  items.push(
    !smsOn
      ? item("sms", "SMS", "off", "Switched off", "comms-card-sms")
      : !from
        ? infobip.smsAvailable
          ? item("sms", "SMS", "ok", `Through Infobip (+${infobip.smsSender})`, "comms-card-sms")
          : item("sms", "SMS", "todo", "Choose the resource's SMS number, or set up Infobip", "comms-numbers")
        : !endpoint
          ? item("sms", "SMS", "todo", `${from} needs the Communication Services resource`, "comms-resource")
          : numbers && !smsNumber
            ? item("sms", "SMS", "bad", `${from} is not one of the resource's numbers`, "comms-numbers")
            : smsNumber && !/outbound/.test(smsNumber.sms)
              ? item("sms", "SMS", "bad", `${from} can't send texts`, "comms-numbers")
              : smsRoute.state !== "ok"
                ? item("sms", "SMS", "warn", `Texts go out from ${from}; replies and delivery reports: ${smsRoute.detail}`, smsRoute.fix)
                : item("sms", "SMS", "ok", `${from} texts ${config.sms.countries.length ? config.sms.countries.join(", ") : "every number"}; replies and delivery reports reach the app`, "comms-card-sms"),
  );
  // WhatsApp: the Infobip line, or the ACS channel with its templates and route.
  const waOn = config.whatsapp.enabled !== false;
  const waRoute = routeItem("whatsapp", "WhatsApp", events, whatsapp.status);
  items.push(
    !waOn
      ? item("whatsapp", "WhatsApp", "off", "Switched off", "comms-card-whatsapp")
      : whatsapp.provider === "infobip"
        ? item("whatsapp", "WhatsApp", "ok", `Through Infobip (+${infobip.sender})`, "comms-card-whatsapp")
        : !whatsapp.channelId
          ? item("whatsapp", "WhatsApp", "todo", "Register the WhatsApp channel on the resource, then enter its ID (or send the number a message)", "comms-whatsapp")
          : templates && !templates.ok
            ? item("whatsapp", "WhatsApp", "bad", templates.detail, "comms-whatsapp")
            : !config.whatsapp.template
              ? item("whatsapp", "WhatsApp", "warn", "No approved template for updates after 24 hours: they wait until the person writes", "comms-whatsapp")
              : waRoute.state !== "ok"
                ? item("whatsapp", "WhatsApp", "warn", `Messages go out; incoming ones: ${waRoute.detail}`, waRoute.fix)
                : item("whatsapp", "WhatsApp", "ok", `Channel ${whatsapp.channelId.slice(0, 8)}…, template ${config.whatsapp.template}`, "comms-whatsapp"),
  );
  // Email: a verified domain and a sender address (ACS Email), unless the Microsoft 365 mailbox sends.
  const mailbox = config.email.mailbox;
  const linked = (email?.linked ?? []).filter((d) => !d.error);
  const verified = linked.filter((d) => d.verified);
  const senders = linked.flatMap((d) => d.senders ?? []);
  items.push(
    mailbox
      ? item("domain", "An email domain, verified", "off", `Not needed: the Microsoft 365 mailbox ${mailbox} sends every email`, "comms-email")
      : !resource
        ? item("domain", "An email domain, verified", endpoint ? "unknown" : "todo", endpoint ? "The app can't read the resource's domains" : "Connect the resource first", "comms-email")
        : email?.error
          ? item("domain", "An email domain, verified", "unknown", email.error, "comms-email")
          : !verified.length
            ? item("domain", "An email domain, verified", "todo", linked.length ? `${linked.map((d) => d.name).join(", ")}: not verified yet` : "No domain is linked to the resource", "comms-email")
            : !verified.some((d) => d.deliverable)
              ? item("domain", "An email domain, verified", "warn", `${verified[0].name}: SPF or DKIM is not verified yet, so emails may land in spam`, "comms-email")
              : item("domain", "An email domain, verified", "ok", verified.filter((d) => d.deliverable).map((d) => d.name).join(", "), "comms-email"),
  );
  const sender = config.email.sender;
  items.push(
    mailbox
      ? item("sender", "The sender address", "ok", `${mailbox} (Microsoft 365 mailbox)`, "comms-email")
      : !sender
        ? item("sender", "The sender address", "todo", senders.length ? "Choose one of the linked domains' addresses" : "Add a sender address to a linked domain", "comms-email")
        : !endpoint
          ? item("sender", "The sender address", "todo", `${sender} sends through ACS Email: connect the resource first`, "comms-resource")
          : !resource || email?.error
          ? item("sender", "The sender address", "unknown", `${sender}: the app can't read the domains to check it`, "comms-email")
          : senders.some((s) => lower(s.address) === lower(sender))
            ? item("sender", "The sender address", "ok", `${sender}${senders.find((s) => lower(s.address) === lower(sender))?.displayName ? ` (“${senders.find((s) => lower(s.address) === lower(sender)).displayName}”)` : ""}`, "comms-email")
            : item("sender", "The sender address", "bad", `${sender} is not a sender address of the domains linked to the resource`, "comms-email"),
  );
  return items;
}

let setup = null;
const forgetSetup = () => {
  setup = null;
};

/** Everything Admin › Communications shows of the setup, read from Azure with the app's identity (kept 30 seconds). */
async function setupView({ fresh = false } = {}) {
  if (fresh) {
    forgetPermissions();
    setup = null;
  }
  if (setup && Date.now() - setup.at < SETUP_MS) return setup.promise;
  const promise = buildSetup();
  setup = { at: Date.now(), promise };
  promise.catch(() => forgetSetup());
  return promise;
}

async function buildSetup() {
  const { endpoint, immutableId, resourceId } = config.acs;
  const [who, { resource, source, error }, reach] = await Promise.all([azureIdentity(), currentResource(), endpoint ? accessCheck(endpoint) : null]);
  const queues = queuesSet();
  const [email, events, templates] = await Promise.all([
    resource ? emailView(resource).catch((e) => ({ error: e.message })) : null,
    resource ? eventsView(resource, queues, { principalId: who.principalId, principalType: who.principalType }).catch((e) => ({ error: e.message })) : null,
    endpoint && whatsapp.channelId ? whatsappTemplates(endpoint, whatsapp.channelId).catch((e) => ({ ok: false, state: "failed", detail: e.message, templates: [] })) : null,
  ]);
  const mismatch = [];
  if (resource && endpoint && host(resource.endpoint) !== host(endpoint)) mismatch.push(`The resource ID is ${resource.name}, the endpoint ${host(endpoint)}: connect one resource`);
  else if (resource && immutableId && resource.immutableId && lower(resource.immutableId) !== lower(immutableId)) mismatch.push(`The immutable ID set is not ${resource.name}'s: its calls' events and audio would be refused. Connect the resource again`);
  else if (resource && endpoint && !immutableId) mismatch.push(`No immutable ID is set, so the calls' events and audio can't be verified: keep ${resource.name}'s resource ID (it fills the immutable ID in)`);
  const numbers = (reach?.numbers ?? null)?.map((n) => ({ ...n, uses: [n.number === config.acs.callerId && "calls", n.number === config.sms.from && "sms", n.number === config.whatsapp.number && "whatsapp"].filter(Boolean) }));
  const view = {
    at: new Date().toISOString(),
    hosted: config.hosted,
    identity: who,
    configured: { resourceId, endpoint, immutableId },
    resource: resource ? { ...resource, source } : null,
    resourceError: error,
    mismatch,
    // A host that is not Azure Container Apps learns it is hosted (and answers calls) when it starts with the immutable ID.
    restart: !config.hosted && Boolean(config.publicHost && immutableId) ? "Restart the app: it places and answers calls once it starts with the resource's immutable ID" : null,
    access: reach ? { ok: reach.ok, state: reach.state, detail: reach.detail } : null,
    numbers,
    buy: { portal: resource ? `https://portal.azure.com/#@${config.tenantId ?? ""}/resource${resource.id}/phonenumbers` : null, docs: DOCS.numbers, countries: DOCS.countries },
    email: email ? { ...email, sender: config.email.sender, mailbox: config.email.mailbox, docs: { custom: DOCS.customDomain, managed: DOCS.managedDomain } } : null,
    events: events ? { ...events, docs: DOCS.events } : null,
    readers: { calls: inbound.status, sms: sms.status, whatsapp: whatsapp.status, email: mailer.reports() },
    whatsapp: { channelId: whatsapp.channelId, source: whatsapp.settings.channelSource, number: config.whatsapp.number || null, template: config.whatsapp.template || null, provider: whatsapp.provider, templates, portal: resource ? `https://portal.azure.com/#@${config.tenantId ?? ""}/resource${resource.id}/overview` : null, docs: DOCS.whatsapp },
    roles: roleAdvice(who, { resource, access: reach, email: email?.error ? null : email, events: events?.error ? null : events }),
    docs: DOCS,
  };
  view.checklist = checklist({ resource, resourceError: error, mismatch, access: reach, numbers, email, events, templates });
  return view;
}

// ---------- actions ----------

/** Saves settings as a Global Administrator would in the form, audited the same way. */
async function saveSettings(id, values, who, action) {
  const { group, changes } = await settings.save(id, values, who);
  if (changes.length) access.audit(who, { category: "settings", action: action ?? `Changed ${group.title}`, target: group.area, detail: changes.join(" · ") });
  forgetSetup();
  return group;
}

/** A resource read from Azure and tried with the app's identity, without connecting to it. */
async function inspect({ resourceId } = {}) {
  const resource = await readResource(resourceId);
  const reach = resource.endpoint ? await accessCheck(resource.endpoint) : { ok: false, state: "failed", detail: "Azure returned no endpoint for it" };
  return { resource, access: { ok: reach.ok, state: reach.state, detail: reach.detail, numbers: reach.numbers?.length ?? null }, current: lower(resource.id) === lower(config.acs.resourceId) || (Boolean(config.acs.endpoint) && host(resource.endpoint) === host(config.acs.endpoint)) };
}

/** Connects the app to a resource: its endpoint and immutable ID come from Azure, never from what is typed. */
async function connect({ resourceId } = {}, who) {
  const resource = await readResource(resourceId);
  if (!resource.endpoint || !resource.immutableId) throw bad(`Azure returned no endpoint or immutable ID for ${resource.name}`, 502);
  const group = await saveSettings("comms.acs", { resourceId: resource.id, endpoint: resource.endpoint, immutableId: resource.immutableId }, who, `Connected Communication Services ${resource.name}`);
  const reach = await accessCheck(resource.endpoint);
  return { resource, group, access: { ok: reach.ok, state: reach.state, detail: reach.detail, numbers: reach.numbers?.length ?? null } };
}

/** Uses one of the resource's numbers for calls, texts or WhatsApp (checked against what it can do). */
async function useNumber({ number, use } = {}, who) {
  if (!["calls", "sms", "whatsapp"].includes(use)) throw bad("Choose what the number is for: calls, sms or whatsapp");
  const target = toE164(number);
  if (!target) throw bad("Choose one of the resource's numbers");
  if (!config.acs.endpoint) throw bad(ACS_SETUP, 409);
  let numbers;
  try {
    numbers = await listNumbers(config.acs.endpoint);
  } catch (error) {
    throw bad(explain(error, "read the resource's phone numbers"), 502);
  }
  const found = numbers.find((n) => n.number === target);
  if (!found) throw bad(`${target} is not one of the resource's numbers`, 409);
  if (use === "calls") {
    if (!/outbound/.test(found.calling)) throw bad(`${target} can't place calls (${CALLS[found.calling] ?? found.calling})`, 409);
    return saveSettings("comms.voice", { callerId: target }, who, `Calls now come from ${target}`);
  }
  if (use === "sms") {
    if (!/outbound/.test(found.sms)) throw bad(`${target} can't send texts (${TEXTS[found.sms] ?? found.sms})`, 409);
    const current = communications.sms.get();
    return saveSettings("comms.sms", { from: target, countries: found.dialCode ? [found.dialCode] : [], ...(current.provider === "infobip" ? { provider: "auto" } : {}) }, who, `Texts now go out from ${target}`);
  }
  return saveSettings("comms.whatsapp", { number: target }, who, `The ACS WhatsApp number is now ${target}`);
}

/** An email action's outcome, audited when it changed something in Azure. */
function emailDone(result, who, action, detail) {
  if (result.ok && !result.blocked) access.audit(who, { category: "settings", action, target: "Communications", detail });
  forgetSetup();
  return result;
}

/** Creates the missing queues and routes, then keeps the new queues in the app (Incoming events). */
async function createRoutes({ storageId = null } = {}, who) {
  const resource = await resourceOrRefuse();
  if (storageId && !parseStorageId(storageId)) throw bad("Choose one of the storage accounts listed");
  const me = await azureIdentity();
  const result = await createEvents(resource, queuesSet(), { storageId, principalId: me.principalId, principalType: me.principalType });
  const keep = Object.fromEntries(Object.entries(result.queues ?? {}).map(([key, url]) => [ROUTES.find((r) => r.key === key).setting, url]));
  if (Object.keys(keep).length) result.group = await saveSettings("comms.events", keep, who, "Set the incoming events' queues");
  const done = result.steps.filter((s) => s.status === "done").map((s) => s.label);
  if (done.length) access.audit(who, { category: "settings", action: "Created the incoming events' routes in Azure", target: "Communications", detail: done.join(" · ").slice(0, 600) });
  forgetSetup();
  return result;
}

// A new mailbox is read at once. Startup reads the saved settings before the inbox has loaded: only after the outbox starts.
onCommunications(({ channel }) => {
  forgetSetup();
  if (channel === "email" && mailer.started && inbox.enabled) inbox.start();
});

export default function register(app, { adminRoute, errorRoute, broadcast }) {
  app.get("/api/communications/status", (_req, res) => res.set("Cache-Control", "no-store").json(communicationsStatus()));
  app.post("/api/communications/test", adminRoute((req, identity) => sendTest(req.body ?? {}, identity)));
  app.get(
    "/api/communications/setup",
    errorRoute((req) => setupView({ fresh: req.query?.fresh === "1" })),
  );
  app.get(
    "/api/communications/resources",
    errorRoute(async () => {
      try {
        return { resources: await listResources() };
      } catch (error) {
        throw bad(explain(error, "list the Communication Services resources (Azure Resource Graph)"), 502);
      }
    }),
  );
  app.get(
    "/api/communications/events",
    errorRoute(async (req) => {
      const resource = await resourceOrRefuse();
      const me = await azureIdentity();
      return eventsView(resource, queuesSet(), { principalId: me.principalId, principalType: me.principalType, storageId: parseStorageId(req.query?.storageId)?.id ?? null });
    }),
  );
  app.post("/api/communications/resource/inspect", adminRoute((req) => inspect(req.body ?? {})));
  app.post("/api/communications/resource/connect", adminRoute((req, identity) => connect(req.body ?? {}, identity)));
  app.post("/api/communications/numbers/use", adminRoute((req, identity) => useNumber(req.body ?? {}, identity)));
  // Numbers bought and released in the app (server/acs-numbers.js): the setup is read again and every console hears of it.
  onNumbersChanged(() => {
    forgetSetup();
    broadcast?.({ type: "communications.numbers.updated" });
  });
  app.get("/api/communications/numbers/countries", errorRoute(() => countries()));
  app.get("/api/communications/numbers/offerings", errorRoute((req) => offerings(req.query?.country)));
  app.get("/api/communications/numbers/localities", errorRoute((req) => localities(req.query?.country, req.query?.type)));
  app.get("/api/communications/numbers/area-codes", errorRoute((req) => areaCodes(req.query?.country, req.query?.type, { locality: req.query?.locality, division: req.query?.division })));
  app.post("/api/communications/numbers/search", adminRoute((req, identity) => search(req.body ?? {}, identity)));
  app.post("/api/communications/numbers/purchase", adminRoute((req, identity) => purchase(req.body ?? {}, identity)));
  app.post("/api/communications/numbers/release", adminRoute((req, identity) => release(req.body ?? {}, identity)));
  app.post(
    "/api/communications/email/link",
    adminRoute(async (req, identity) => {
      const resource = await resourceOrRefuse();
      return emailDone(await linkDomain(resource, req.body?.domainId), identity, "Linked an email domain to Communication Services", String(req.body?.domainId ?? "").split("/").pop());
    }),
  );
  app.post(
    "/api/communications/email/sender",
    adminRoute(async (req, identity) => {
      const resource = await resourceOrRefuse();
      const result = emailDone(await addSender(resource, req.body ?? {}), identity, "Added an email sender address", String(req.body?.username ?? ""));
      if (result.ok && req.body?.use === true) result.group = await saveSettings("comms.email", { sender: result.address }, identity, `Emails now go out from ${result.address}`);
      return result;
    }),
  );
  app.post("/api/communications/email/verify", adminRoute(async (req, identity) => emailDone(await verifyDomain(req.body ?? {}), identity, "Asked Azure to verify an email domain's DNS record", `${String(req.body?.domainId ?? "").split("/").pop()} · ${req.body?.type ?? ""}`)));
  app.post("/api/communications/email/domain", adminRoute(async (req, identity) => emailDone(await addDomain({ serviceId: req.body?.serviceId, managed: req.body?.managed === true, name: req.body?.name }), identity, "Added an email domain", req.body?.managed === true ? "Azure-managed" : String(req.body?.name ?? ""))));
  app.post(
    "/api/communications/email/service",
    adminRoute(async (req, identity) => {
      const resource = await resourceOrRefuse();
      return emailDone(await createService(resource, req.body ?? {}), identity, "Created an Email Communication Service", String(req.body?.name ?? ""));
    }),
  );
  app.post("/api/communications/events/create", adminRoute((req, identity) => createRoutes(req.body ?? {}, identity)));
}
