// Email goes out from the organisation's own mailbox only: never an Azure-managed ACS address while a mailbox is set.
// Nothing here reaches Azure: the settings below only let the server modules load, and every check is in memory.
import { test } from "node:test";
import assert from "node:assert/strict";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;

const { transportFor } = await import("../server/mailer.js");
const { industry } = await import("../server/industry.js");
const { BUILT_IN_PACKS } = await import("../server/industry-packs.js");
const { CONTACTS } = await import("../server/personas.js");

const mailbox = "concierge@demo.example";
const sender = "DoNotReply@00000000-0000-0000-0000-000000000000.azurecomm.net";

test("With a mailbox set, only Exchange sends: while it is not ready the email waits, never ACS Email", () => {
  assert.equal(transportFor({ mailbox, sender, exchange: "ready" }), "exchange");
  for (const exchange of ["checking", "denied", "off"]) assert.equal(transportFor({ mailbox, sender, exchange }), null, exchange);
  assert.equal(transportFor({ mailbox, sender: "", exchange: "denied" }), null);
});

test("A copy without a mailbox sends with ACS Email, and with nothing set nothing sends", () => {
  assert.equal(transportFor({ mailbox: "", sender, exchange: "off" }), "acs");
  assert.equal(transportFor({ mailbox: "", sender: "", exchange: "off" }), null);
});

test("What an agent hands to a person goes to the edition's own person: QNBN's key account manager, the hotel's front office", () => {
  assert.equal(industry.active().id, "hospitality");
  assert.equal(industry.handoffContact(), CONTACTS.front_office_manager);
  assert.equal(BUILT_IN_PACKS.telecom.handoff, "c_account_manager");
  for (const pack of Object.values(BUILT_IN_PACKS)) if (pack.handoff) assert.ok(pack.contacts.some((c) => c.key === pack.handoff), `${pack.id} hands off to one of its own contacts`);
});
