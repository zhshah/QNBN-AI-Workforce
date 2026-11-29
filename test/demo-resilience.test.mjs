// Before a live demo: what keeps the hosted app steady when Azure or Dynamics 365 misbehave. A simulated call the content
// filter refuses is asked again with its recent lines; the Dynamics 365 sync catches up on the cases it missed and names a
// missing privilege; QNBN's spare parts are written to Dynamics 365 in an order its lookups accept, with movement rows
// that never overwrite another day's. Nothing here reaches Azure, Dynamics 365 or the model.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
process.env.QNBN_INVENTORY_FILE = path.join(os.tmpdir(), `qnbn-inventory-resilience-${process.pid}.json`);
process.on("exit", () => fs.rmSync(process.env.QNBN_INVENTORY_FILE, { force: true }));

const { contentFiltered, filteredCategories } = await import("../server/azure.js");
const { recentOnly } = await import("../server/sim-call.js");
const { catchUpPlan, syncReason, D365_KINDS } = await import("../server/qnbn-dynamics.js");
const { inventoryRows, INVENTORY_CHOICES, MOVE, movementName, PART, STOCK, STORE } = await import("../server/qnbn-d365-inventory.js");
const { qnbnInventory, PARTS, WAREHOUSES } = await import("../server/qnbn-inventory.js");

test("Azure OpenAI's content filter is told apart from other errors, with the categories it flagged", () => {
  const body = JSON.stringify({ error: { message: "The response was filtered due to the prompt triggering Azure OpenAI's content management policy.", code: "content_filter", status: 400, innererror: { code: "ResponsibleAIPolicyViolation", content_filter_result: { hate: { filtered: false, severity: "safe" }, jailbreak: { filtered: true, detected: true }, violence: { filtered: false, severity: "low" } } } } });
  assert.deepEqual(filteredCategories(body), ["jailbreak"]);
  assert.deepEqual(filteredCategories(JSON.stringify({ error: { message: "The response was filtered due to the prompt triggering Azure OpenAI's content management policy." } })), [], "a refusal that names no category");
  assert.equal(filteredCategories(JSON.stringify({ error: { code: "429", message: "Rate limit" } })), null);
  assert.equal(filteredCategories("<html>Bad gateway</html>"), null);
  assert.ok(contentFiltered(Object.assign(new Error("x"), { contentFilter: [] })));
  assert.ok(!contentFiltered(new Error("HTTP 400")));
});

test("a refused call turn is asked again with the instructions and the recent lines, never a tool result without its call", () => {
  const sys = { role: "system", content: "You are Karim." };
  const call = { role: "assistant", content: null, tool_calls: [{ id: "t1", type: "function", function: { name: "lookup", arguments: "{}" } }] };
  const lines = Array.from({ length: 12 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: `line ${i}` }));
  const all = [sys, ...lines.slice(0, 6), call, { role: "tool", tool_call_id: "t1", content: "{}" }, ...lines.slice(6)];
  const short = recentOnly(all, 9);
  assert.equal(short[0], sys, "the instructions stay");
  assert.notEqual(short[1].role, "tool", "no orphaned tool result");
  assert.equal(short.at(-1).role, "system", "a note to keep it plain comes last");
  assert.ok(short.length <= 11 && short.length < all.length);
  const kept = recentOnly(all, 8);
  assert.ok(kept.every((m, i) => m.role !== "tool" || kept[i - 1]?.tool_calls), "a tool result follows its call");
  assert.deepEqual(recentOnly([sys], 8).map((m) => m.role), ["system", "system"]);
});

test("the Dynamics 365 catch-up creates the live cases the sync missed, a major incident before its tickets, and closes resolved ones", () => {
  const NOW = Date.parse("2026-11-02T08:00:00Z");
  const ago = (min) => new Date(NOW - min * 60_000).toISOString();
  const incidents = [
    { id: "MI-26-901", live: true, status: "open", openedAt: ago(5000) },
    { id: "MI-26-902", live: true, status: "resolved", openedAt: ago(4000), restoredAt: ago(3000) },
    { id: "MI-26-046", status: "resolved", openedAt: ago(9000), restoredAt: ago(8000) },
  ];
  const tickets = [
    { id: "TT-26-30001", live: true, incident: "MI-26-901", status: "open", openedAt: ago(5000) },
    { id: "TT-26-30023", live: true, incident: "MI-26-902", status: "resolved", openedAt: ago(4000), restoredAt: ago(3000) },
    { id: "TT-26-30024", live: true, incident: "MI-26-902", status: "resolved", openedAt: ago(4000), restoredAt: ago(3000) },
    { id: "TT-26-30200", live: true, status: "open", openedAt: ago(2) },
    { id: "TT-26-30201", live: true, status: "resolved", openedAt: ago(600), restoredAt: ago(1) },
  ];
  const states = new Map([["MI-26-902", 1], ["TT-26-30023", 0], ["TT-26-30024", 1], ["TT-26-30201", 0]]);
  const steps = catchUpPlan({ incidents, tickets }, states, NOW).map((s) => `${s.type} ${s.record.id}`);
  assert.deepEqual(steps, ["opened MI-26-901", "opened TT-26-30001", "resolved TT-26-30023"]);
  assert.deepEqual(
    catchUpPlan({ incidents: [{ id: "MI-26-950", live: true, status: "resolved", openedAt: ago(90), restoredAt: ago(30) }], tickets: [] }, new Map(), NOW).map((s) => s.type),
    ["opened", "resolved"],
    "a missing case that is already resolved is created, then closed",
  );
  assert.deepEqual(catchUpPlan({ incidents, tickets }, new Map(incidents.concat(tickets).map((r) => [r.id, r.status === "resolved" ? 1 : 0])), NOW), [], "nothing missing, nothing to do");
});

test("a refused Dynamics 365 write names the privilege the app's identity lacks", () => {
  const long = `POST /incidents: HTTP 403 Principal user (Id=12345678-9abc-4def-8123-456789abcdef, type=8, roleCount=2, privilegeCount=1202, accessMode='4 Non-interactive', AADObjectId='eeeeeeee-ffff-4aaa-8bbb-cccccccccccc', MetadataCachePrivilegesCount=13870, businessUnitId=23456789-abcd-4ef1-8234-56789abcdef0, ApplicationId=ffffffff-aaaa-4bbb-8ccc-dddddddddddd) is missing prvAppendToAccount privilege (Id=b7ea6e3f-1e6b-4ef4-a0fc-a6d3f62a3cc6) on OTC=1 for entity 'account'. context: ${"x".repeat(400)}`;
  assert.equal(syncReason(new Error(long)), "POST /incidents: HTTP 403: the app's identity is missing the prvAppendToAccount privilege (account)");
  assert.equal(syncReason(new Error("PATCH /qnbn_spareparts: HTTP 400 bad")), "PATCH /qnbn_spareparts: HTTP 400 bad");
  assert.ok(syncReason(new Error("y".repeat(900))).length <= 300);
});

test("QNBN's spare parts become Dynamics 365 rows: stores and parts before the stock and moves that name them", async () => {
  await qnbnInventory.reset();
  await qnbnInventory.reserve({ sku: "OLT-GPON-16", near: "CO-LS", for: "TT-26-30039 · OLT-LUS-03 card 4" });
  const issued = await qnbnInventory.issue({ id: (await qnbnInventory.reserve({ sku: "SFP-GPON-CP", warehouse: "WH-LS", qty: 2, for: "Splice crew" })).id, engineer: "Khalid Al-Marri" });
  await qnbnInventory.transfer({ sku: "SC-288-IL", from: "WH-RY", to: "WH-LS", qty: 1 });
  await qnbnInventory.reorder({ sku: "OLT-GPON-16" });
  const snap = qnbnInventory.snapshot();
  const rows = inventoryRows(snap, { now: Date.parse("2026-11-02T08:00:00Z"), currency: { "transactioncurrencyid@odata.bind": "/transactioncurrencies(qar)" } });
  const order = rows.map((r) => r.table);
  const last = (t) => order.lastIndexOf(t);
  const first = (t) => order.indexOf(t);
  assert.ok(last(STORE) < first(STOCK) && last(PART) < first(STOCK) && last(STOCK) < first(MOVE), "a row is written after the rows it names");
  assert.equal(rows.filter((r) => r.table === STORE).length, WAREHOUSES.length);
  assert.equal(rows.filter((r) => r.table === PART).length, PARTS.length);
  assert.equal(new Set(rows.map((r) => `${r.table.logical}|${r.name}`)).size, rows.length, "every row has its own key");
  assert.ok(rows.every((r) => r.name.length <= 40), "names fit the 40-character primary column");

  const olt = rows.find((r) => r.table === PART && r.name === "OLT-GPON-16").body;
  const item = qnbnInventory.item("OLT-GPON-16");
  assert.equal(olt.qnbn_available, item.available);
  assert.equal(olt.qnbn_onorder, item.ordered);
  assert.equal(olt.qnbn_stockstatus, INVENTORY_CHOICES.stockStatus[item.status].value);
  const ls = rows.find((r) => r.table === STOCK && r.name === "OLT-GPON-16 @ WH-LS").body;
  assert.equal(ls["qnbn_SparePart@odata.bind"], "/qnbn_spareparts(qnbn_name='OLT-GPON-16')");
  assert.equal(ls["qnbn_PartsStore@odata.bind"], "/qnbn_partsstores(qnbn_name='WH-LS')");
  assert.equal(ls["transactioncurrencyid@odata.bind"], "/transactioncurrencies(qar)", "money in riyals");

  const moves = rows.filter((r) => r.table === MOVE);
  assert.equal(moves.length, snap.transactions.length);
  const reserve = moves.find((m) => m.body.qnbn_purpose?.startsWith("TT-26-30039")).body;
  assert.equal(reserve.qnbn_ticketnumber, "TT-26-30039", "the ticket a part is reserved for");
  const handed = moves.find((m) => m.body.qnbn_reference === issued.id).body;
  assert.equal(handed.qnbn_issuedto, "Khalid Al-Marri");
  assert.equal(handed.qnbn_movementtype, INVENTORY_CHOICES.movement.Issued.value);
  const moved = moves.find((m) => m.body.qnbn_movementtype === INVENTORY_CHOICES.movement.Transferred.value).body;
  assert.equal(moved["qnbn_ToStore@odata.bind"], "/qnbn_partsstores(qnbn_name='WH-LS')");
  const po = moves.find((m) => m.body.qnbn_movementtype === INVENTORY_CHOICES.movement.Ordered.value).body;
  assert.match(po.qnbn_dueon, /^\d{4}-\d{2}-\d{2}$/, "a purchase order carries its due date");
  assert.equal(po["qnbn_FromStore@odata.bind"], undefined);
  // The numbers start again with each day's opening stock: the day keeps each movement's row its own.
  assert.notEqual(movementName({ ref: "RSV-26-7500", at: "2026-11-01T10:00:00Z" }), movementName({ ref: "RSV-26-7500", at: "2026-11-02T10:00:00Z" }));
  assert.equal(movementName({ ref: "RSV-26-7500", at: "2026-11-01T22:30:00Z" }), "RSV-26-7500 · 2026-11-02", "the Doha day");
  for (const kind of ["part", "store"]) assert.ok(D365_KINDS.includes(kind), `${kind} opens in Dynamics 365`);
  await qnbnInventory.reset();
});
