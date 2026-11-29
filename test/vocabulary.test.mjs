// The edition's vocabulary rewords words, never names: an address, a link, a path or an identifier stays as it is.
import { test } from "node:test";
import assert from "node:assert/strict";
import { rewriter } from "../server/vocabulary.js";

const say = rewriter({ words: { concierge: "service desk agent", guest: "client", guests: "clients", hotel: "network", "check-out": "close-out", room: "port" } });

test("words in a sentence follow the edition", () => {
  assert.equal(say("The concierge will call the guest."), "The service desk agent will call the client.");
  assert.equal(say("A concierge answers"), "A service desk agent answers");
  assert.equal(say("Late check-out for 3 guests"), "Late close-out for 3 clients");
  assert.equal(say("A guest-facing screen"), "A client-facing screen");
  assert.equal(say("**Concierge**: ready"), "**Service desk agent**: ready");
});

test("an email address, a link, a path or an identifier keeps its words", () => {
  assert.equal(say("From concierge@demo.example"), "From concierge@demo.example");
  assert.equal(say("Write to Concierge@demo.example."), "Write to Concierge@demo.example.");
  assert.equal(say("Open https://hotel-concierge.example.com/guest"), "Open https://hotel-concierge.example.com/guest");
  assert.equal(say("Index network-concierge-demo-rec, hybrid search"), "Index network-concierge-demo-rec, hybrid search");
  assert.equal(say("Identity id-concierge-app"), "Identity id-concierge-app");
  assert.equal(say("Saved in data/guest.json"), "Saved in data/guest.json");
  assert.equal(say("the field guest.name"), "the field guest.name");
});

test("a phrase never breaks a compound", () => {
  assert.equal(say("A concierge-led tour"), "A concierge-led tour");
  assert.equal(say("Room 12 and the room-by-room plan"), "Port 12 and the room-by-room plan");
});

test("an email or a Dynamics 365 record that arrives is not a guest's arrival", async () => {
  const { KEEP_WORDS } = await import("../server/vocabulary.js");
  const telecom = rewriter({ words: { ...KEEP_WORDS, arrives: "is activated", booking: "circuit" } });
  assert.equal(telecom("When an email arrives"), "When an email arrives");
  assert.equal(telecom("When a client's email arrives…"), "When a client's email arrives…");
  assert.equal(telecom("When a service order arrives from Dynamics 365"), "When a service order arrives from Dynamics 365");
  assert.equal(telecom("When a booking arrives from Dynamics 365"), "When a circuit arrives from Dynamics 365");
});
