// Every email sent in the mailbox's name has a copy in its Sent Items (server/mailer.js): a booth lead's notification that
// ACS Email sends (ACS keeps none: the app files one, sent and read, never a draft) and one that goes out from the mailbox
// itself (Exchange files it: saveToSentItems). Microsoft Graph is a local stand-in (GRAPH_BASE_URL, loopback only) and ACS
// Email is stubbed: nothing here reaches Azure or sends an email.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

const requests = [];
let sentItems = { status: 201, draft: false };
const graph = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const body = raw ? JSON.parse(raw) : null;
    requests.push({ method: req.method, path: decodeURIComponent(req.url), body });
    const reply = (status, json) => {
      res.writeHead(status, json ? { "Content-Type": "application/json" } : {});
      res.end(json ? JSON.stringify(json) : undefined);
    };
    if (req.url.endsWith("/sendMail")) return reply(body?.message?.toRecipients ? 202 : 400, body?.message?.toRecipients ? null : { error: { code: "ErrorInvalidRecipients", message: "no recipients" } });
    if (req.url.endsWith("/mailFolders/sentitems/messages")) return reply(sentItems.status, sentItems.status === 201 ? { id: "AAMk-copy", isDraft: sentItems.draft, subject: body.subject } : { error: { code: "ErrorAccessDenied", message: "Access is denied." } });
    if (req.method === "DELETE") return reply(204);
    reply(404, { error: { code: "NotFound", message: req.url } });
  });
});
await new Promise((resolve) => graph.listen(0, "127.0.0.1", resolve));

Object.assign(process.env, { GRAPH_BASE_URL: `http://127.0.0.1:${graph.address().port}`, M365_MAILBOX: "concierge@demo.example", EMAIL_SENDER: "concierge@demo.example", PUBLIC_HOSTNAME: "", ACS_IMMUTABLE_ID: "" });
for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;

const { EmailClient } = await import("@azure/communication-email");
const acsSent = [];
EmailClient.prototype.beginSend = async function (message) {
  acsSent.push(message);
  return { pollUntilDone: async () => ({ id: `acs-${acsSent.length}`, status: "Succeeded" }) };
};
const { mailer } = await import("../server/mailer.js");
const lead = { to: "presenter@outside.example", subject: "MWC Doha lead: Aisha Al-Kuwari, Head of Digital at Example Holding", html: "<p>Aisha wants a demo</p>", text: "Aisha wants a demo", replyTo: { address: "aisha@example.qa", name: "Aisha Al-Kuwari" } };
const copies = () => requests.filter((r) => r.path.endsWith("/mailFolders/sentitems/messages"));

test.after(() => graph.close());

test("mail: a lead that ACS Email sends gets its copy in the mailbox's Sent Items, sent and read, never a draft", async () => {
  const result = await mailer.notify(lead);
  assert.equal(result.ok, true);
  assert.equal(result.transport, "acs");
  assert.equal(result.sentCopy, true);
  assert.equal(acsSent.length, 1, "sent once, by ACS Email");
  assert.deepEqual(acsSent[0].recipients.to, [{ address: "presenter@outside.example" }]);
  const [copy] = copies();
  assert.ok(copy, "a copy was filed");
  assert.match(copy.path, /\/users\/concierge@demo\.example\/mailFolders\/sentitems\/messages$/, "in the mailbox's own Sent Items");
  assert.equal(copy.body.subject, lead.subject);
  assert.deepEqual(copy.body.toRecipients, [{ emailAddress: { address: "presenter@outside.example" } }]);
  assert.deepEqual(copy.body.replyTo, [{ emailAddress: { address: "aisha@example.qa", name: "Aisha Al-Kuwari" } }]);
  assert.equal(copy.body.from.emailAddress.address, "concierge@demo.example", "from the address it went out from");
  assert.equal(copy.body.isRead, true);
  const props = Object.fromEntries(copy.body.singleValueExtendedProperties.map((p) => [p.id, p.value]));
  assert.equal(props["Integer 0x0E07"], "1", "flagged read and sent, not a draft");
  assert.ok(Math.abs(Date.parse(props["SystemTime 0x0039"]) - Date.now()) < 60_000, "dated when it went out");
  assert.equal(requests.filter((r) => r.path.endsWith("/sendMail")).length, 0, "the mailbox did not send it a second time");
});

test("mail: a copy dated when an earlier email went out; a refused or draft copy is reported, and never left behind", async () => {
  const at = "2026-11-06T00:19:03.937Z";
  assert.equal(await mailer.fileSentCopy({ ...lead, at }), true);
  const props = Object.fromEntries(copies().at(-1).body.singleValueExtendedProperties.map((p) => [p.id, p.value]));
  assert.equal(props["SystemTime 0x0039"], at);
  assert.equal(props["SystemTime 0x0E06"], at);
  sentItems = { status: 403, draft: false };
  assert.equal(await mailer.fileSentCopy(lead), false, "Exchange refused it");
  sentItems = { status: 201, draft: true };
  assert.equal(await mailer.fileSentCopy(lead), false, "Exchange kept it as a draft");
  assert.ok(requests.some((r) => r.method === "DELETE" && r.path.endsWith("/messages/AAMk-copy")), "the draft is deleted");
  // The email itself has gone out even when the copy could not be filed.
  sentItems = { status: 403, draft: false };
  const result = await mailer.notify({ ...lead, subject: "MWC Doha lead: second visitor" });
  assert.equal(result.ok, true);
  assert.equal(result.sentCopy, false);
  sentItems = { status: 201, draft: false };
});
