// The incoming events' queues follow Admin › Communications › Incoming events (server/event-queues.js): the hosted app
// reads the queue set for each kind of event, another one from the moment it is saved (the loop on the old one ends),
// and none once it is emptied. The queues are fakes: nothing reaches Azure.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = (name) => path.join(os.tmpdir(), `event-queues-${process.pid}-${name}.json`);
const FILES = { SETTINGS_FILE: tmp("settings"), ACCESS_FILE: tmp("access"), DIRECTORY_FILE: tmp("directory"), DIRECTORY_SNAPSHOT_FILE: tmp("snapshot"), INDUSTRY_FILE: tmp("industry"), PLATFORM_FILE: tmp("platform"), INTEGRATIONS_FILE: tmp("integrations") };
const queue = (account, name) => `https://${account}.queue.core.windows.net/${name}`;
for (const key of ["CONTAINER_APP_NAME", "WHATSAPP_PROVIDER", "M365_MAILBOX", "INFOBIP_BASE_URL", "INFOBIP_API_KEY", "INFOBIP_SMS_SENDER", "INFOBIP_WHATSAPP_SENDER"]) delete process.env[key];
Object.assign(process.env, FILES, {
  // The hosted app: only it reads the queues.
  PUBLIC_HOSTNAME: "app.example.test",
  ACS_ENDPOINT: "https://acs-test.communication.azure.com",
  ACS_IMMUTABLE_ID: "00000000-1111-4222-8333-444444444444",
  INCOMING_CALLS_QUEUE: queue("stfirst", "incoming-calls"),
  SMS_EVENTS_QUEUE: queue("stfirst", "sms-events"),
  WHATSAPP_EVENTS_QUEUE: queue("stfirst", "whatsapp-events"),
  EMAIL_EVENTS_QUEUE: queue("stfirst", "email-events"),
  VOICELIVE_ENDPOINT: "https://ai-test.cognitiveservices.azure.com/",
  EMBEDDING_ENDPOINT: "https://ai.example.invalid",
  SEARCH_ENDPOINT: "https://search.example.invalid",
  CHAT_DEPLOYMENT: "",
});
process.on("exit", () => {
  for (const f of Object.values(FILES)) fs.rmSync(f, { force: true });
});

const { eventQueues } = await import("../server/event-queues.js");
const polled = [];
eventQueues.client = (url) => ({
  receiveMessages: async () => (polled.push(url), { receivedMessageItems: [] }),
  deleteMessage: async () => {},
});
const { config } = await import("../server/config.js");
const { settings } = await import("../server/settings.js");
const { inbound } = await import("../server/inbound.js");
const { sms } = await import("../server/sms.js");
const { whatsapp } = await import("../server/whatsapp.js");
const { mailer } = await import("../server/mailer.js");
await settings.load();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const KINDS = ["incoming-calls", "sms-events", "whatsapp-events", "email-events"];

test("each kind of event is read from the queue set now, another one from the moment it is saved, none once emptied", async () => {
  assert.equal(config.hosted, true);
  await inbound.start();
  sms.start();
  whatsapp.start();
  mailer.start();
  await sleep(50);
  assert.deepEqual(KINDS.map((k) => polled.includes(queue("stfirst", k))), [true, true, true, true]);
  await settings.save("comms.events", { callsQueue: queue("stsecond", "calls"), smsQueue: queue("stsecond", "texts"), whatsappQueue: queue("stsecond", "whatsapp"), emailQueue: queue("stsecond", "email") });
  await sleep(50);
  assert.deepEqual([config.inbound.eventsQueue, config.sms.eventsQueue, config.whatsapp.eventsQueue, config.email.eventsQueue], [queue("stsecond", "calls"), queue("stsecond", "texts"), queue("stsecond", "whatsapp"), queue("stsecond", "email")]);
  assert.deepEqual(["calls", "texts", "whatsapp", "email"].map((q) => polled.includes(queue("stsecond", q))), [true, true, true, true]);
  assert.equal(mailer.reports().queue, queue("stsecond", "email"));
  // The incoming calls' loop on the first queue ends after its pause (a second): it is never read again.
  const before = polled.filter((u) => u === queue("stfirst", "incoming-calls")).length;
  await sleep(1300);
  assert.equal(polled.filter((u) => u === queue("stfirst", "incoming-calls")).length, before);
  assert.ok(polled.filter((u) => u === queue("stsecond", "calls")).length >= 2, "the new one is read again and again");
  // Emptied: nobody answers calls and no delivery report is read.
  await settings.save("comms.events", { callsQueue: "", smsQueue: "", whatsappQueue: "", emailQueue: "" });
  assert.equal(inbound.status.enabled, false);
  assert.equal(mailer.reports().queue, null);
  assert.match(sms.status.error, /No SMS events queue is set \(Admin › Communications › Incoming events\)/);
  sms.stop();
});
