// The AI Orchestrator never asks a person to press Confirm while no plan is on the table: a reply that does is sent back
// to propose the plan (or rewritten). These check how such a reply is recognised. Nothing here reaches Azure or the model.
import { test } from "node:test";
import assert from "node:assert/strict";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;

const { asksToConfirm } = await import("../server/orchestrator.js");

test("a reply that asks to press the Confirm button is recognised", () => {
  for (const text of [
    "Press **Confirm** to start this response. The plan is designed to avoid waiting for Kahramaa.",
    "Please press **Confirm** in the plan card, or tell me what to change.",
    "Click Confirm when you're ready.",
    "Hit **Confirm** and the agents start.",
    "Confirm and run, or ask me to change a step.",
    "**Confirm** to start, or tell me what to change.",
  ])
    assert.ok(asksToConfirm(text), text);
});

test("asking someone to confirm a fact, or confirming in a step, is not an ask for the button", () => {
  for (const text of [
    "Can you confirm the circuit ID?",
    "Peter will confirm escorted access to start the works tomorrow.",
    "Rania sends a press release to confirm the outage to clients.",
    "Karim calls the facilities manager to confirm the generator is running.",
    "Five framework agreements need a renewal decision within the next six months.",
    "",
    null,
  ])
    assert.equal(asksToConfirm(text), false, String(text));
});
