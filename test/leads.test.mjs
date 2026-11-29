// Booth leads (server/leads.js): a visitor scans the QR code and leaves their details; each one is checked, kept and
// emailed to the notification address (never shown in the app), with Reply going to the visitor. The big screen only
// counts them. Nothing here reaches Azure: the mailer is replaced and the leads go to a temporary file.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "leads-"));
process.env.LEADS_FILE = path.join(dir, "leads.json");
process.env.LEAD_NOTIFY_EMAIL = "presenter@example.com";
// The mailbox whose Sent Items keep a copy of every lead email (fileSentCopy is replaced below).
process.env.M365_MAILBOX = "concierge@demo.example";
for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;

const { mailer } = await import("../server/mailer.js");
const sent = [];
mailer.notify = async (message) => {
  sent.push(message);
  return { ok: true, transport: "exchange" };
};
// Copies filed in the mailbox's Sent Items (lead emails ACS Email sent before the mailbox kept them).
const filed = [];
mailer.fileSentCopy = async (message) => {
  filed.push(message);
  return true;
};
// An ACS lead email from before the mailbox kept a copy of each: filed once at startup, dated when it went out.
fs.writeFileSync(process.env.LEADS_FILE, JSON.stringify({ version: 1, leads: [{ id: "LD-0A0A0A", createdAt: "2026-11-05T23:34:15.092Z", name: "Earlier Visitor", title: "CIO", company: "Example Bank", email: "earlier@example.qa", mobile: null, interests: [], note: null, edition: null, source: "qr", notified: { ok: true, at: "2026-11-06T00:19:03.485Z", attempts: 1, reason: null, transport: "acs" } }] }));
const { INTERESTS, leadOf, leads } = await import("../server/leads.js");
const { leadPage } = await import("../server/lead-page.js");
await leads.load();

const visitor = (extra = {}) => ({ name: "Aisha Al-Kuwari", title: "Head of Digital", company: "Example Holding", email: "Aisha@Example.qa", mobile: "+974 5555 1234", interests: ["operations", "industry", "nope"], note: "Call me <b>after</b> the event", consent: true, ...extra });
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

test("leads: the form is checked and tidied", () => {
  const lead = leadOf(visitor());
  assert.equal(lead.email, "aisha@example.qa", "email in lower case");
  assert.deepEqual(lead.interests, ["operations", "industry"], "only interests the form offers");
  assert.equal(lead.note, "Call me b after /b the event", "no markup");
  for (const [field, body] of [
    ["name", { name: " " }],
    ["title", { title: "" }],
    ["company", { company: "x" }],
    ["email", { email: "not-an-email" }],
    ["mobile", { mobile: "call me" }],
    ["consent", { consent: "yes" }],
  ]) {
    assert.throws(() => leadOf(visitor(body)), (e) => e.status === 400 && e.field === field, `${field} is checked`);
  }
  assert.equal(leadOf(visitor({ mobile: "" })).mobile, null, "the mobile number is optional");
});

test("leads: an email ACS sent before the mailbox kept copies is filed in its Sent Items once, dated when it went out", async () => {
  await settle();
  assert.equal(filed.length, 1, "filed once at startup");
  const [copy] = filed;
  assert.equal(copy.to, "presenter@example.com");
  assert.match(copy.subject, /^MWC Doha lead: Earlier Visitor, CIO at Example Bank$/);
  assert.equal(copy.at, "2026-11-06T00:19:03.485Z", "dated when the email went out");
  assert.deepEqual(copy.replyTo, { address: "earlier@example.qa", name: "Earlier Visitor" });
  const earlier = leads.list().find((l) => l.id === "LD-0A0A0A");
  assert.equal(earlier.notified.sentCopy, true);
  assert.equal(earlier.notified.transport, "acs", "the email itself is not sent again");
  assert.equal(sent.some((m) => /Earlier Visitor/.test(m.subject)), false);
});

test("leads: a visitor's details are kept, emailed with Reply to the visitor, and counted", async () => {
  const before = leads.stats().today;
  const { id, first } = await leads.add(visitor(), { ip: "10.0.0.1", edition: { id: "banking", name: "Banking" } });
  assert.match(id, /^LD-[0-9A-F]{6}$/);
  assert.equal(first, "Aisha");
  await settle();
  const mail = sent.at(-1);
  assert.equal(mail.to, "presenter@example.com");
  assert.deepEqual(mail.replyTo, { address: "aisha@example.qa", name: "Aisha Al-Kuwari" });
  assert.match(mail.subject, /Aisha Al-Kuwari, Head of Digital at Example Holding/);
  assert.match(mail.html, /Banking edition/, "what was on the screen");
  assert.ok(!mail.html.includes("<b>after"), "the visitor's words are escaped");
  const kept = leads.list().find((l) => l.id === id);
  assert.equal(kept.notified.ok, true);
  assert.deepEqual(kept.interestLabels, [INTERESTS.find(([k]) => k === "operations")[1], INTERESTS.find(([k]) => k === "industry")[1]]);
  assert.equal(leads.stats().today, before + 1);
  const saved = JSON.parse(fs.readFileSync(process.env.LEADS_FILE, "utf8"));
  assert.ok(saved.leads.some((l) => l.id === id), "saved to its file");
});

test("leads: the same visitor twice is one lead; the hidden field drops a bot", async () => {
  const count = leads.list().length;
  const a = await leads.add(visitor({ email: "omar@example.com", name: "Omar Haddad" }), { ip: "10.0.0.2" });
  const b = await leads.add(visitor({ email: "OMAR@example.com", name: "Omar Haddad", title: "CIO" }), { ip: "10.0.0.2" });
  assert.equal(b.id, a.id);
  assert.equal(leads.list().find((l) => l.id === a.id).title, "CIO", "the second form updates the first");
  const bot = await leads.add(visitor({ email: "bot@example.com" }), { ip: "10.0.0.3", bot: true });
  assert.match(bot.id, /^LD-/, "a bot is thanked like anyone");
  assert.equal(leads.list().length, count + 1, "but only Omar is kept");
});

test("leads: one phone cannot flood the form", async () => {
  let refused = null;
  for (let i = 0; i < 40 && !refused; i++) {
    try {
      await leads.add(visitor({ email: `visitor${i}@example.com` }), { ip: "10.9.9.9" });
    } catch (error) {
      refused = error;
    }
  }
  assert.equal(refused?.status, 429);
});

test("leads: the CSV export is safe in a spreadsheet; a lead can be removed", async () => {
  const { id } = await leads.add(visitor({ email: "x@example.com", company: "=HYPERLINK(1)", note: 'He said "hi", twice' }), { ip: "10.0.0.4" });
  const csv = leads.csv();
  assert.match(csv.split("\r\n")[0], /^Reference,When \(UTC\),Name,Role,Company,Email/);
  assert.ok(csv.includes("'=HYPERLINK(1)"), "a formula is written as text");
  assert.ok(csv.includes('"He said ""hi"", twice"'), "quotes and commas are escaped");
  await leads.remove(id);
  assert.equal(leads.list().some((l) => l.id === id), false);
  await assert.rejects(() => leads.remove(id), (e) => e.status === 404);
});

test("leads: the visitor's page runs only its own script and style", () => {
  const html = leadPage({ nonce: "abc123", interests: INTERESTS });
  assert.equal((html.match(/nonce="abc123"/g) ?? []).length, 2, "the style and the script carry the nonce");
  assert.ok(!/ style="/.test(html), "no inline style attributes (the policy would block them)");
  assert.ok(!/<script src=|<link (?!rel="icon" href="data:,">)/.test(html), "nothing loaded from elsewhere (the icon is empty, inline)");
  for (const [key] of INTERESTS) assert.ok(html.includes(`value="${key}"`), `offers ${key}`);
  assert.ok(html.includes("/api/public/leads"));
  assert.ok(!html.includes("@microsoft.com") && !html.includes("presenter@"), "no address on the page");
});

test("leads: an email that went out through Exchange to an outside address is sent once more through ACS", async () => {
  const { needsResend } = await import("../server/leads.js");
  const viaExchange = { notified: { ok: true, transport: "exchange", attempts: 1 } };
  const opts = { to: "presenter@example.com", mailbox: "concierge@demo.example", acs: true };
  assert.equal(needsResend(viaExchange, opts), true, "outside the mailbox's domain, ACS available");
  assert.equal(needsResend(viaExchange, { ...opts, acs: false }), false, "without ACS there is no other way to send it");
  assert.equal(needsResend(viaExchange, { ...opts, to: "someone@demo.example" }), false, "inside the mailbox's domain Exchange delivers");
  assert.equal(needsResend({ notified: { ...viaExchange.notified, resent: true } }, opts), false, "only once");
  assert.equal(needsResend({ notified: { ok: true, transport: "acs" } }, opts), false, "already through ACS");
  assert.equal(needsResend({ notified: { ok: false, transport: "exchange" } }, opts), false, "a failed one is retried anyway");
});

test("leads: at a sending limit the email waits without counting as a failed attempt; Email again sends it now", async () => {
  const before = mailer.notify;
  mailer.notify = async () => ({ ok: false, transport: "acs", wait: true, reason: "ACS Email sending limit reached: sent shortly" });
  const { id } = await leads.add(visitor({ email: "waiting@example.com" }), { ip: "10.3.0.1" });
  await settle();
  let lead = leads.list().find((l) => l.id === id);
  assert.equal(lead.notified.ok, false);
  assert.equal(lead.notified.attempts, 0, "not a failed attempt");
  assert.match(lead.notified.reason, /limit reached/);
  mailer.notify = before;
  const count = sent.length;
  const r = await leads.resend(id);
  assert.equal(r.notified.ok, true);
  assert.equal(sent.length, count + 1, "sent now");
  lead = leads.list().find((l) => l.id === id);
  assert.equal(lead.notified.attempts, 1);
  await assert.rejects(() => leads.resend("LD-000000"), (e) => e.status === 404);
});
test("leads: lead emails have their own hourly budget; beyond it they wait their turn, every lead is kept", async () => {
  const kept = [];
  for (let i = 0; i < 12; i++) kept.push((await leads.add(visitor({ email: `budget${i}@example.com` }), { ip: `10.2.0.${i}` })).id);
  await settle();
  const mine = leads.list().filter((l) => kept.includes(l.id));
  assert.equal(mine.length, 12, "every one is kept");
  assert.ok(sent.length <= 30, `at most 30 lead emails in the hour (${sent.length})`);
  const waiting = mine.filter((l) => !l.notified.ok);
  assert.ok(waiting.length >= 1, "the ones past the budget wait");
  for (const l of waiting) assert.match(l.notified.reason, /Waiting its turn/);
  assert.equal(waiting[0].notified.attempts, 0, "waiting is not a failed attempt");
});