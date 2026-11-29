// QNBN's AI service desk (server/service-desk.js): who calls or writes is a client's representative, found by their
// name and organisation (or a reference of theirs), never a hotel guest; the CRM resolves them so every channel and
// process takes them; the desk's instructions and tools are a network operator's. Nothing here reaches Azure or a model.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
process.env.QNBN_FILE = path.join(os.tmpdir(), `qnbn-desk-test-${process.pid}.json`);
process.on("exit", () => fs.rmSync(process.env.QNBN_FILE, { force: true }));

const { industry } = await import("../server/industry.js");
const desk = await import("../server/service-desk.js");
const { crm } = await import("../server/crm.js");
const { representativesOf } = await import("../server/crm-people.js");

/** Runs `fn` with the Telecommunications edition active, then puts the hotel back. */
async function asTelecom(fn) {
  industry.active = () => industry.pack("telecom");
  try {
    return await fn();
  } finally {
    delete industry.active;
  }
}

test("the organisation is found in what people say, and short names only as the whole answer", () =>
  asTelecom(() => {
    assert.equal(desk.clientNamed("Ooredoo NOC")?.id, "ACC-OOREDOO");
    assert.equal(desk.clientNamed("I'm calling from Dukhan Bank")?.id, "ACC-DUKHAN");
    assert.equal(desk.clientNamed("Ministry of Interior")?.id, "ACC-MOI");
    assert.equal(desk.clientNamed("qatarenergy")?.id, "ACC-QE");
    assert.equal(desk.clientNamed("SC")?.id, "ACC-SC");
    assert.equal(desk.clientNamed("the disco"), null, "two letters inside a word are not a client");
    assert.equal(desk.clientNamed("Acme Widgets"), null);
  }));

test("a representative is found by name at their client; two people with one first name need the full name", () =>
  asTelecom(() => {
    const reps = representativesOf("ACC-OOREDOO");
    assert.ok(reps.length >= 2, "Ooredoo has representatives on file");
    const primary = reps.find((r) => r.primary);
    const found = desk.identify({ name: primary.name, organisation: "Ooredoo's transmission NOC" });
    assert.equal(found.key, `rep:${primary.id}`);
    assert.equal(found.record.client.id, "ACC-OOREDOO");
    assert.equal(found.record.b2b.registered, true);
    const [first] = primary.name.split(" ");
    const misheard = `${first.slice(0, -1)}${first.at(-1) === "a" ? "e" : "a"}`;
    assert.equal(desk.personNamed(reps, `${misheard} ${primary.name.split(" ").slice(1).join(" ")}`)?.id, primary.id, "a misheard letter still finds them");
    const twins = [
      { id: "A", name: "Sara Khalifa" },
      { id: "B", name: "Sara Mansour" },
    ];
    assert.equal(desk.personNamed(twins, "Sara"), "ambiguous");
    assert.equal(desk.personNamed(twins, "Sara Mansour")?.id, "B");
  }));

test("someone from a client who is not on its list is taken for faults, and nothing on the account", () =>
  asTelecom(() => {
    const found = desk.identify({ name: "Zahir Shah", organisation: "Ooredoo", role: "NOC engineer", phone: "+97455572293" });
    assert.match(found.key, /^rep:x-[0-9a-f]{6}$/);
    assert.equal(found.record.b2b.registered, false);
    assert.equal(found.record.company, representativesOf("ACC-OOREDOO").length ? "Ooredoo" : found.record.company);
    const ctx = { guestId: found.key, caller: "+97455572293" };
    crm.useVirtual(desk.representative);
    const invoices = desk.recordsTool(ctx, { view: "invoices" });
    assert.match(invoices.output.error, /not on .* contact list/);
    assert.match(desk.instructions({ record: crm.get(found.key), channel: "whatsapp" }), /share nothing about the account/);
  }));

test("a reference of the client's identifies the organisation; nothing identifies nobody", () =>
  asTelecom(() => {
    assert.equal(desk.clientOfReference("ACC-QCHEH")?.id, "ACC-QCHEH");
    assert.equal(desk.identify({ organisation: "Nowhere Ltd", name: "A Person" }).reason, "organisation");
    assert.equal(desk.identify({}).reason, "details");
    assert.equal(desk.identify({ organisation: "QCHEH" }).reason, "name");
  }));

test("the CRM resolves a representative like a guest, and a copy changes without storing anything", async () =>
  asTelecom(async () => {
    crm.useVirtual(desk.representative);
    const rep = representativesOf("ACC-QCHEH").find((r) => r.primary);
    const record = crm.get(`rep:${rep.id}`);
    assert.equal(record.fullName, rep.name);
    assert.equal(record.client.id, "ACC-QCHEH");
    assert.equal(record.booking.roomNumber, null);
    const changed = await crm.update(`rep:${rep.id}`, (g) => g.tasks.push({ id: "T-1" }), "test");
    assert.equal(changed.tasks.length, 1);
    assert.equal(crm.get(`rep:${rep.id}`).tasks.length, 0, "nothing stored");
    assert.equal(crm.get("rep:nobody-here"), null);
  }));

test("a number many representatives share needs their name; the desk's words are a network operator's", () =>
  asTelecom(() => {
    const shared = desk.byPhone("+97455572293");
    assert.equal(shared.key, null);
    assert.ok(shared.candidates > 1);
    const text = desk.instructions({ channel: "inbound", caller: "+974 5557 2293", candidates: shared.candidates });
    assert.match(text, /identify_client/);
    assert.match(text, /QNBN \(Qatar National Broadband Network\)/);
    assert.doesNotMatch(text.replace(/never call them guests or customers of a hotel, never mention rooms, bookings or stays/, ""), /\b(guest|hotel|room|booking)s?\b/i);
    const names = desk.tools().map((t) => t.name);
    assert.deepEqual(names, ["identify_client", "client_records", "search_qnbn_knowledge", "hand_over_request", "escalate_to_front_desk"]);
  }));

test("outside QNBN's edition the desk is off and resolves nobody", () => {
  assert.equal(desk.active(), false);
  assert.equal(desk.representative("rep:c_ooredoo"), null);
  assert.equal(desk.byPhone("+97455572293").candidates, 0);
});
