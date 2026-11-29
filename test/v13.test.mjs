// V13 unit tests: QNBN's spare parts (server/qnbn-inventory.js) and the field-dispatch runbook built on them. A part is
// reserved at the store nearest the central office, issued to an engineer with its serial number, moved between stores
// and reordered from its vendor; the record steps the agents run are checked before they run and capture what the next
// steps say; and every edition's sample alarm starts its own runbook. Nothing here reaches Azure or the model, and the
// stock goes to a temp file.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
process.env.QNBN_FILE = path.join(os.tmpdir(), `qnbn-v13-${process.pid}.json`);
process.env.QNBN_INVENTORY_FILE = path.join(os.tmpdir(), `qnbn-inventory-v13-${process.pid}.json`);
process.on("exit", () => {
  for (const file of [process.env.QNBN_FILE, process.env.QNBN_INVENTORY_FILE]) fs.rmSync(file, { force: true });
});

const { PARTS, qnbnInventory, WAREHOUSES } = await import("../server/qnbn-inventory.js");
const { cleanRecord, RECORD_ACTIONS, recordProblems, runRecordAction } = await import("../server/qnbn-actions.js");
const { BUILT_IN_PACKS } = await import("../server/industry-packs.js");
const { bestRunbook } = await import("../server/network-alarms.js");

const TELECOM = BUILT_IN_PACKS.telecom;
const DISPATCH = TELECOM.processes.find((p) => p.name.startsWith("Faulty OLT line card"));
const runbooksOf = (pack) => (pack.processes ?? []).filter((p) => p.trigger?.type === "signal" && p.trigger.signal?.match);
const storeOf = (item, wh) => item.stores.find((st) => st.warehouse === wh);

test("inventory: the opening stock adds up, serial numbers match the cards on hand, the open jobs hold theirs", async () => {
  await qnbnInventory.reset();
  const v = qnbnInventory.view();
  assert.equal(v.summary.parts, PARTS.length);
  assert.equal(v.items.length, PARTS.length);
  assert.equal(v.warehouses.length, WAREHOUSES.length);
  for (const x of v.items) {
    assert.equal(x.onHand, x.stores.reduce((s, st) => s + st.onHand, 0), x.sku);
    assert.equal(x.available, x.stores.reduce((s, st) => s + st.available, 0), x.sku);
    for (const st of x.stores) {
      assert.equal(st.available, Math.max(0, st.onHand - st.reserved), `${x.sku} at ${st.warehouse}`);
      if (x.serialised) assert.equal(st.serials.length, st.onHand, `${x.sku} serial numbers at ${st.warehouse}`);
    }
  }
  assert.equal(v.summary.openReservations, v.reservations.length);
  for (const r of v.reservations) assert.ok(storeOf(qnbnInventory.item(r.sku), r.warehouse).reserved >= r.qty, r.id);
  // The story starts on the edge: five line cards on hand, a minimum of five.
  assert.equal(qnbnInventory.item("OLT-GPON-16").status, "At minimum");
  assert.ok(qnbnInventory.view({ q: "rectifier" }).items.every((x) => x.sku === "RECT-48V-3K"));
  assert.ok(qnbnInventory.view({ warehouse: "VAN-KM" }).items.every((x) => storeOf(x, "VAN-KM")?.onHand > 0));
});

test("reserve: the nearest store to the central office that has the part, then the next nearest", async () => {
  await qnbnInventory.reset();
  const first = await qnbnInventory.reserve({ sku: "OLT-GPON-16", near: "CO-LS", for: "OLT-LUS-03 card 4" });
  assert.match(first.id, /^RSV-26-\d{4}$/);
  assert.equal(first.warehouse, "WH-LS");
  assert.equal(first.bin, "LS-B-01-04");
  assert.equal(first.driveMinutes, 4);
  // Lusail's one card is taken: West Bay's cage is 16 minutes away, Al Rayyan's central store 28.
  assert.equal((await qnbnInventory.reserve({ sku: "OLT-GPON-16", near: "CO-LS" })).warehouse, "WH-WB");
  assert.equal((await qnbnInventory.reserve({ sku: "olt line card", near: "CO-LS" })).warehouse, "WH-RY", "found by its name");
  assert.equal(qnbnInventory.item("OLT-GPON-16").status, "Below minimum");
  await assert.rejects(qnbnInventory.reserve({ sku: "OLT-GPON-16", qty: 3, near: "CO-LS" }), (e) => e.status === 409 && e.available === 2);
  await assert.rejects(qnbnInventory.reserve({ sku: "ZZZ-999" }), (e) => e.status === 404);
  await assert.rejects(qnbnInventory.reserve({ sku: "OLT-GPON-16", warehouse: "WH-XX" }), /not one of QNBN's stores/);
});

test("issue: the reservation leaves the stock with its serial number, read from the captured reservation", async () => {
  await qnbnInventory.reset();
  const before = qnbnInventory.item("OLT-GPON-16");
  const serials = storeOf(before, "WH-LS").serials;
  const r = await qnbnInventory.reserve({ sku: "OLT-GPON-16", near: "CO-LS", for: "OLT-LUS-03 card 4" });
  // A record step's ID is clipped to 30 characters: the reservation number is still read from it.
  const captured = `${r.id} · ${r.warehouseName}, bin ${r.bin}, 4 min from CO-LS`.slice(0, 30);
  const issued = await qnbnInventory.issue({ id: captured, engineer: "Khalid Al-Marri" });
  assert.match(issued.id, /^ISS-26-\d{4}$/);
  assert.equal(issued.reservation, r.id);
  assert.deepEqual(issued.serials, serials.slice(0, 1));
  assert.equal(issued.availableAfter, before.available - 1);
  assert.equal(issued.belowMinimum, true);
  const after = qnbnInventory.item("OLT-GPON-16");
  assert.equal(after.onHand, before.onHand - 1);
  assert.equal(after.reserved, 0);
  assert.equal(storeOf(after, "WH-LS").onHand, 0);
  assert.equal(after.transactions[0].type, "Issued");
  assert.equal(after.transactions[0].to, "Khalid Al-Marri");
  assert.ok(!qnbnInventory.view().reservations.some((x) => x.id === r.id), "no longer open");
  await assert.rejects(qnbnInventory.issue({ id: r.id }), (e) => e.status === 409);
  await assert.rejects(qnbnInventory.issue({ id: "RSV-26-0001" }), (e) => e.status === 404);
});

test("issue at the counter (no reservation): reserved and issued at once, nothing left open", async () => {
  await qnbnInventory.reset();
  const open = qnbnInventory.view().summary.openReservations;
  const x = await qnbnInventory.issue({ sku: "SFP-GPON-CP", warehouse: "VAN-KM", qty: 2, engineer: "Khalid Al-Marri" });
  assert.equal(x.warehouse, "VAN-KM");
  assert.equal(qnbnInventory.view().summary.openReservations, open);
  const sfp = qnbnInventory.item("SFP-GPON-CP");
  assert.equal(storeOf(sfp, "VAN-KM").onHand, 2);
  assert.equal(storeOf(sfp, "VAN-KM").reserved, 0);
  assert.equal(sfp.reservations.find((r) => r.id === x.reservation)?.status, "Issued");
});

test("transfer: stock and serial numbers move between stores, never more than is free", async () => {
  await qnbnInventory.reset();
  const t = await qnbnInventory.transfer({ sku: "OLT-GPON-16", from: "WH-RY", to: "WH-LS", qty: 2 });
  assert.match(t.id, /^TRF-26-\d{4}$/);
  const olt = qnbnInventory.item("OLT-GPON-16");
  assert.equal(storeOf(olt, "WH-RY").onHand, 1);
  assert.equal(storeOf(olt, "WH-LS").onHand, 3);
  assert.equal(storeOf(olt, "WH-LS").serials.length, 3);
  assert.equal(olt.onHand, 5);
  await assert.rejects(qnbnInventory.transfer({ sku: "OLT-GPON-16", from: "WH-RY", to: "WH-LS", qty: 2 }), (e) => e.status === 409);
  await assert.rejects(qnbnInventory.transfer({ sku: "OLT-GPON-16", from: "WH-RY", to: "WH-RY" }), /two different stores/);
  // Stock held for a job does not move: 2 of Al Rayyan's 4 rectifiers are reserved.
  await assert.rejects(qnbnInventory.transfer({ sku: "RECT-48V-3K", from: "WH-RY", to: "WH-WK", qty: 3 }), (e) => e.status === 409);
  // A store that never held the part gets a bin for it.
  await qnbnInventory.transfer({ sku: "OLT-GPON-16", from: "WH-LS", to: "VAN-KM", qty: 1 });
  assert.equal(storeOf(qnbnInventory.item("OLT-GPON-16"), "VAN-KM").bin, "VAN-KM-IN");
});

test("reorder: a purchase order with the vendor, due after its lead time, enough to clear the minimum", async () => {
  await qnbnInventory.reset();
  await qnbnInventory.reserve({ sku: "OLT-GPON-16", near: "CO-LS" });
  const po = await qnbnInventory.reorder({ sku: "OLT-GPON-16" });
  assert.match(po.id, /^PO-26-\d{4}$/);
  assert.equal(po.vendor, "Nordline Access Systems");
  assert.equal(po.qty, 6, "twice the minimum of 5, less the 4 available");
  assert.equal(po.valueQar, 6 * 38_500);
  assert.ok(Math.abs((Date.parse(po.dueAt) - Date.parse(po.at)) / 86_400_000 - 35) < 0.01, "35 days' lead time");
  assert.equal((await qnbnInventory.reorder({ sku: "OLT-GPON-16", qty: 2 })).valueQar, 77_000);
  assert.equal(qnbnInventory.item("OLT-GPON-16").ordered, 8);
  assert.equal(qnbnInventory.view().summary.openOrders, 2);
});

test("the stock is kept in its file and read back", async () => {
  await qnbnInventory.reset();
  const r = await qnbnInventory.reserve({ sku: "FC-288-SM", near: "CO-RY" });
  const saved = JSON.parse(fs.readFileSync(process.env.QNBN_INVENTORY_FILE, "utf8"));
  assert.ok(saved.reservations.some((x) => x.id === r.id));
  await qnbnInventory.load();
  assert.ok(qnbnInventory.view().reservations.some((x) => x.id === r.id));
  // Yesterday's file: the day starts from the opening stock.
  fs.writeFileSync(process.env.QNBN_INVENTORY_FILE, JSON.stringify({ ...saved, day: "2000-01-01" }));
  await qnbnInventory.load();
  assert.ok(!qnbnInventory.view().reservations.some((x) => x.id === r.id), "yesterday's stock is not carried over");
  await qnbnInventory.reset();
  assert.ok(!qnbnInventory.view().reservations.some((x) => x.id === r.id), "a demo reset goes back to the opening stock");
});

test("record steps: part actions are checked before they run and capture what the next steps say", async () => {
  await qnbnInventory.reset();
  for (const a of ["part.reserve", "part.issue", "part.transfer", "part.reorder"]) assert.ok(RECORD_ACTIONS[a], a);
  const reserve = cleanRecord({ action: "part.reserve", sku: "OLT-GPON-16", qty: "1", site: "CO-LS", text: "OLT-LUS-03 card 4", bogus: "x" });
  assert.deepEqual(reserve, { action: "part.reserve", text: "OLT-LUS-03 card 4", site: "CO-LS", sku: "OLT-GPON-16", qty: 1 });
  assert.deepEqual(recordProblems(reserve), []);
  assert.match(recordProblems({ action: "part.reserve" }).join(" "), /needs sku/);
  assert.match(recordProblems({ action: "part.reserve", sku: "ZZZ-999" }).join(" "), /not a part in QNBN's catalogue/);
  assert.match(recordProblems({ action: "part.transfer", sku: "OLT-GPON-16", warehouse: "WH-RY", to: "WH-XX" }).join(" "), /WH-XX is not one of QNBN's stores/);
  assert.deepEqual(recordProblems({ action: "part.issue", id: "{Reservation}", engineer: "Khalid Al-Marri" }), [], "a placeholder is filled when the step runs");

  const made = await runRecordAction(reserve, "Yousef");
  assert.match(made.id, /^RSV-26-\d{4} · Lusail Field Store, bin LS-B-01-04, 4 min from CO-LS$/);
  const issued = await runRecordAction(cleanRecord({ action: "part.issue", id: made.id, engineer: "Khalid Al-Marri" }), "Yousef");
  assert.match(issued.id, /^ISS-26-\d{4} · 1 × GPON OLT line card, 16 ports \(C\+\) to Khalid Al-Marri \(serial OLT[0-9A-F]{7}\)$/);
  const po = await runRecordAction(cleanRecord({ action: "part.reorder", sku: "OLT-GPON-16", qty: 2 }), "Hana");
  assert.match(po.id, /^PO-26-\d{4}$/);
  assert.match(po.summary, /QAR 77,000/);
});

test("the field dispatch runbook: its alarm starts it; stock checked live, reserved near the CO, engineer dispatched with a standby, card issued, clients told, restocked after approval", () => {
  assert.ok(DISPATCH, "the runbook is in the telecom pack");
  assert.equal(bestRunbook(DISPATCH.alarm, runbooksOf(TELECOM))?.scenario, DISPATCH);
  // The console's default sample stays the first runbook (the fibre cut): this one is listed after it.
  assert.notEqual(TELECOM.processes.find((p) => p.alarm), DISPATCH);
  const steps = Object.fromEntries(DISPATCH.steps.map((s) => [s.id, s]));
  const kinds = DISPATCH.steps.map((s) => (s.type === "record" ? s.record.action : s.type));
  for (const k of ["data", "part.reserve", "call", "part.issue", "whatsapp", "email", "approval", "part.reorder", "d365", "end"]) assert.ok(kinds.includes(k), k);
  for (const s of DISPATCH.steps.filter((x) => x.type === "record")) assert.deepEqual(recordProblems(cleanRecord(s.record)), [], s.id);
  assert.equal(steps.s3.record.site, "CO-LS");
  assert.equal(steps.s4.noAnswer, "s4b");
  assert.ok(steps.s4.outcomes.some((o) => o.next === "s4b"));
  assert.equal(steps.s5.record.action, "part.issue");
  assert.equal(steps.s5b.record.action, "part.issue");
  const olt = PARTS.find((p) => p.sku === "OLT-GPON-16");
  assert.equal(steps.s9.amount, steps.s10.record.qty * olt.unitCost, "the approval is for what is ordered");
  assert.match(steps.s4.facts, /\{Reservation\}/);
  assert.match(steps.s6.message, /\{Part issued\}/);
});

test("every edition's sample alarm starts its own runbook", () => {
  for (const pack of Object.values(BUILT_IN_PACKS)) {
    if (pack.id === "telecom") continue;
    const runbooks = runbooksOf(pack);
    for (const p of runbooks.filter((x) => x.alarm)) assert.equal(bestRunbook(p.alarm, runbooks)?.scenario?.name, p.name, `${pack.id}: ${p.name}`);
  }
});

test("the runbook's part steps run in the process engine: the reservation one step captures is issued by the next, then restocked", async () => {
  await qnbnInventory.reset();
  const { default: custom } = await import("../server/playbooks/custom.js");
  const step = (id, next) => ({ ...DISPATCH.steps.find((s) => s.id === id), ...(next ? { next } : {}) });
  const w = {
    id: "WF-13D15P",
    lead: DISPATCH.leadAgent,
    status: "working",
    statusText: "",
    steps: [],
    calls: [],
    guestId: null,
    data: { scenario: { name: DISPATCH.name, steps: [step("s3", "s5"), step("s5", "s10"), step("s10", "s13"), step("s13")] }, visits: [], log: [] },
  };
  const asked = [];
  const engine = {
    get: (id) => (id === w.id ? w : null),
    update: async (_id, fn) => (fn(w), w),
    step: (x, key, patch) => Object.assign(x.steps.find((s) => s.key === key), patch),
    permitted: async (_id, args) => (asked.push(args), { ok: true }),
    pause: async () => {},
  };
  await custom.onRelease(engine, w);
  const records = w.data.log.filter((e) => e.type === "record");
  assert.deepEqual(records.map((e) => e.result), ["done", "done", "done"], JSON.stringify(w.steps.map((s) => s.detail)));
  assert.match(records[0].answers.Reservation, /^RSV-26-\d{4} · Lusail Field Store, bin LS-B-01-04, 4 min from CO-LS$/);
  assert.match(records[1].answers["Part issued"], /^ISS-26-\d{4} · 1 × GPON OLT line card.* to Khalid Al-Marri \(serial OLT[0-9A-F]{7}\)$/);
  assert.match(records[2].answers["Purchase order"], /^PO-26-\d{4}$/);
  assert.deepEqual(asked.map((a) => a.op), ["crm.write", "crm.write", "po.request"], "each step checked against the agent's permissions");
  assert.equal(w.status, "completed");
  assert.match(w.statusText, /Card issued \(ISS-26-\d{4}/);
  const olt = qnbnInventory.item("OLT-GPON-16");
  assert.equal(olt.onHand, 4);
  assert.equal(olt.reserved, 0);
  assert.equal(olt.ordered, 2);
});
