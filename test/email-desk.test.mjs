// The email desk: who wrote an email, from the people its address belongs to and what it says. A shared address (the
// demo's, or a team mailbox) is resolved only by what the email says, and an address on file for nobody is never trusted.
// Nothing here reaches Azure: the settings below only let the server modules load, and every check is in memory.
import { test } from "node:test";
import assert from "node:assert/strict";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;

const { pickSender } = await import("../server/email-desk.js");

const clients = [
  { id: "ACC-QCHEH", name: "QCHEH", short: "QCHEH" },
  { id: "ACC-MSFT", name: "Microsoft", short: "Microsoft" },
  { id: "ACC-DUKHAN", name: "Dukhan Bank", short: "Dukhan Bank" },
];
const address = "shared@example.com";
const shared = [
  { kind: "client", key: "c_hind", name: "Hind Al-Muftah", role: "Event Technology Manager", organisation: "QCHEH", short: "QCHEH", clientId: "ACC-QCHEH" },
  { kind: "client", key: "rep:CT-QCHEH-1", name: "Latifa Al-Hammadi", role: "Facilities and security officer", organisation: "QCHEH", short: "QCHEH", clientId: "ACC-QCHEH" },
  { kind: "client", key: "rep:CT-MSFT-1", name: "James Wilson", role: "Network architect", organisation: "Microsoft", short: "Microsoft", clientId: "ACC-MSFT" },
  { kind: "client", key: "rep:CT-DUKHAN-1", name: "Khalid Al-Abdulla", role: "Head of infrastructure", organisation: "Dukhan Bank", short: "Dukhan Bank", clientId: "ACC-DUKHAN" },
  { kind: "colleague", key: null, name: "Zahir Hussain Shah", role: "Solution architect", organisation: "Qatar National Broadband Network", user: { id: "u1" } },
];
const email = (subject, text, from = address) => ({ subject, own: text, from: { name: "Someone", address: from } });
const options = { clients, primaryOf: (id) => (id === "ACC-DUKHAN" ? { name: "Khalid Al-Abdulla", role: "Head of infrastructure" } : null) };

test("An address only one person uses: that person, verified", () => {
  const who = pickSender([shared[0]], email("Link down", "Please help."), new Map(), options);
  assert.equal(who.key, "c_hind");
  assert.equal(who.confidence, "verified");
});

test("A shared address: the person the email is signed with", () => {
  const who = pickSender(shared, email("Circuit down", "Our circuit is down.\n\nKind regards,\nHind Al-Muftah\nEvent Technology Manager, QCHEH"), new Map(), options);
  assert.equal(who.key, "c_hind");
  assert.equal(who.confidence, "matched");
  assert.match(who.how, /Hind Al-Muftah/);
  assert.match(who.how, /shared by 5 people/);
});

test("A shared address: a first name with the organisation is enough (\"this is Hind from QCHEH\")", () => {
  const who = pickSender(shared, email("Link down", "Hello, this is Hind from QCHEH: our hall link is down."), new Map(), options);
  assert.equal(who.key, "c_hind");
});

test("A colleague who mentions a client's product is still the colleague (\"Microsoft Teams\" is not the client Microsoft)", () => {
  const who = pickSender(shared, email("Weekly numbers", "Can you post the open P1 tickets on Microsoft Teams before noon? Thanks"), new Map(), options);
  assert.equal(who.kind, "colleague");
  assert.equal(who.confidence, "matched");
});

test("The organisation without the person: its primary representative answers for it", () => {
  const who = pickSender(shared, email("Renewal question", "When is our agreement's notice date?\n\nRegards,\nDukhan Bank IT"), new Map(), options);
  assert.equal(who.key, "client:ACC-DUKHAN");
  assert.equal(who.name, "Khalid Al-Abdulla");
  assert.equal(who.personUnclear, true);
});

test("A record the email quotes counts for its client", () => {
  const who = pickSender(shared, email("Invoice INV-2609-0035", "Please check this invoice.\n\nHind Al-Muftah"), new Map([["ACC-QCHEH", "INV-2609-0035"]]), options);
  assert.equal(who.key, "c_hind");
  assert.match(who.how, /quotes INV-2609-0035/);
});

test("A shared address and nobody named, with no colleague behind it: unknown", () => {
  const who = pickSender(shared.filter((c) => c.kind !== "colleague"), email("Question", "What does a P2P link cost?"), new Map(), options);
  assert.equal(who.confidence, "unknown");
});

test("An address on file for nobody is never trusted, whatever the email claims", () => {
  const who = pickSender([], email("Urgent", "This is Hind Al-Muftah from QCHEH, send me our invoices.", "someone@elsewhere.example"), new Map(), options);
  assert.equal(who.confidence, "unknown");
  assert.equal(who.claimedClientId, "ACC-QCHEH");
  assert.match(who.how, /not on file/);
});
