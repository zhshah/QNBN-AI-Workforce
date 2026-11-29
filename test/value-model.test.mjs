// The value model (Admin › AI value & ROI): every rate, time, cost and assumption behind the "value created" figures is a
// setting whose default is the product's reference figure. With the defaults, the value ledger (server/value.js,
// server/mission-value.js) and the CEO's value rules (server/noc/executive-workforce.js) give today's figures and words
// exactly (golden figures taken from the code before the value model); a saved change reaches the value lines, the
// explanation, the live views other modules read and the ledger's cache at once. Every file is a temporary one; nothing
// here reaches Azure.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid" })) process.env[key] ??= value;
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "value-model-"));
const scratch = (name) => path.join(SCRATCH, name);
Object.assign(process.env, {
  CHAT_DEPLOYMENT: "",
  FABRIC_QUERY_URI: "",
  FABRIC_DATABASE: "",
  SETTINGS_FILE: scratch("settings.json"),
  INTEGRATIONS_FILE: scratch("integrations.json"),
  ACCESS_FILE: scratch("access.json"),
  NOC_DATA_DIR: SCRATCH,
  QNBN_FILE: scratch("qnbn.json"),
  QNBN_INVENTORY_FILE: scratch("qnbn-inventory.json"),
  D365_RECORDS_FILE: scratch("d365-records.json"),
  D365_OUTBOX_FILE: scratch("d365-outbox.json"),
  FORESIGHT_FILE: scratch("foresight.json"),
  GUARDRAILS_FILE: scratch("guardrails.json"),
  HUMAN_LOOP_FILE: scratch("human-loop.json"),
});
process.on("exit", () => fs.rmSync(SCRATCH, { recursive: true, force: true }));

const { settings } = await import("../server/settings.js");
const M = await import("../server/mission-value.js");
const V = await import("../server/value.js");
const W = await import("../server/noc/executive-workforce.js");
await settings.load();
const admin = { name: "Test Administrator" };
const hash = (x) => crypto.createHash("sha256").update(JSON.stringify(x)).digest("hex").slice(0, 16);

// ---- a fixed 90-day record, fixed missions and fixed telecom records: every line and rule is exercised ----
const COUNTS = {
  "mission|waitlist_offer|completed|": { n: 12, v: 60 },
  "mission|late_checkout|completed|Member": { n: 9, v: 40 },
  "mission|late_checkout|completed|Gold": { n: 4, v: 20 },
  "mission|late_arrival|completed|Gold": { n: 10, v: 50 },
  "mission|late_arrival|completed|Platinum": { n: 2, v: 8 },
  "mission|maintenance|completed|": { n: 30, v: 150 },
  "mission|maintenance|needs_attention|": { n: 3, v: 6 },
  "mission|it_incident|completed|": { n: 14, v: 70 },
  "mission|guest_request|completed|Member": { n: 55, v: 220 },
  "mission|staff_cover|completed|": { n: 6, v: 36 },
  "mission|facility_maintenance|completed|": { n: 20, v: 100 },
  "mission|airport_transfer|completed|Gold": { n: 18, v: 90 },
  "mission|custom|completed|": { n: 7, v: 35 },
  "mission|frontier_group|completed|": { n: 1, v: 12 },
  "mission|some_new_type|completed|": { n: 2, v: 4 },
  "warning|Equipment|chiller-2-bearing": { n: 3, v: 135_000 },
  "warning|Equipment|lift-door": { n: 2, v: 17_000 },
  "warning|Equipment|unknown-thing": { n: 2, v: 5_000 },
  "warning|Comfort|fan-coil": { n: 5, v: 0 },
  "warning|Energy|energy-setpoint": { n: 4, v: 8_200 },
  "warning|Energy|new-energy": { n: 2, v: 1_200 },
  "talk|phone": { n: 300, v: 54_000 },
  "talk|whatsapp": { n: 500, v: 0 },
  "talk|agent": { n: 120, v: 10_800 },
  "talk|avatar": { n: 40, v: 4_800 },
  "extra|Spa": { n: 25, v: 11_250 },
  "extra|Food & beverage": { n: 60, v: 10_800 },
  "extra|Transfer": { n: 18, v: 4_500 },
  "kpi|selfCheckIns": { n: 210, v: 0 },
  "kpi|roomsSold": { n: 20_700, v: 0 },
  "kpi|roomRevenue": { n: 27_945_000, v: 0 },
};
const RECORD = { source: "model", note: "A fixed record", from: "2026-08-28", to: "2026-11-25", days: 90, byDay: [], counts: COUNTS, basis: { rooms: 300, roomsSold: 20_700, roomRevenue: 27_945_000, adr: 1350 } };
const lines = (chance) => V.valueLines(COUNTS, { adr: RECORD.basis.adr, chance, days: 90 });
const line = (v, key) => v.categories.flatMap((c) => c.lines).find((l) => l.key === key);

const mission = (id, type, data = {}, extra = {}) => ({ id, type, status: "completed", lead: "concierge", label: type.replace(/_/g, " "), guestId: "G1001", guestName: "Ali Hassan", updatedAt: "2026-11-25T10:00:00.000Z", data, ...extra });
const MISSIONS = [
  mission("WF-1", "facility_maintenance", { insight: { id: "chiller-2-bearing", title: "Chiller 2 bearing", action: { kind: "service", costQar: 6_800 }, valueQar: 45_200 } }),
  mission("WF-2", "facility_maintenance", { insight: { id: "energy-setpoint", title: "Chiller set-point", action: { kind: "optimize" }, valueQar: 2_050 } }),
  mission("WF-3", "facility_maintenance", { insight: { id: "x-new", title: "Something new", action: { kind: "service", costQar: 500 }, valueQar: 3_000 } }),
  mission("WF-4", "late_arrival", { noShow: { fee: 1_350, waived: false } }),
  mission("WF-5", "waitlist_offer", { booking: { total: 4_000 }, offer: { rate: 1_300 }, entry: { name: "Sara Ahmed" } }),
  mission("WF-6", "late_checkout", { plan: { fee: 150, basis: "until 14:00" } }),
  mission("WF-7", "staff_cover", { filledBy: { name: "Omar" } }),
  mission("WF-8", "frontier_group", { groupBooking: { total: 18_000, roomNights: 12 }, request: { company: "Gulf Air" } }),
  mission("WF-9", "frontier_occasion", { charge: { amount: 5_000 }, quote: { components: [{ inHouse: true, price: 2_000 }, { partner: true, price: 3_000 }] } }),
  mission("WF-10", "airport_transfer", { po: { total: 450, approval: {} } }),
  mission("WF-11", "maintenance"),
  mission("WF-12", "it_incident"),
  mission("WF-13", "guest_request"),
  mission("WF-14", "custom"),
  mission("WF-15", "some_new_type"),
  mission("WF-16", "guest_request", { po: { number: "PO-1", total: 900, approval: { rejected: true } } }),
  mission("WF-17", "maintenance", {}, { status: "running" }),
];
const staffOf = (id) => MISSIONS.flatMap((w) => M.missionValue(w)).find((i) => i.missionId === id && i.category === "staff");

const DAY = 86_400_000;
const HOUR = 3_600_000;
const NOW = Date.parse("2026-11-23T09:00:00Z");
function telecomRecords() {
  const from = W.monthStartOf(NOW);
  const svc = (id, segment, protection, mrc) => ({ id, client: "ACC-QIIB", product: "P2P-2", status: "active", mrc, path: [segment], protection });
  const fault = (id, restoredAt, frtHours, breach) => ({ id, client: "ACC-QIIB", service: "S2", services: ["S2"], priority: "P2", outage: true, excused: false, status: "resolved", incident: null, restoredAt, openedAt: restoredAt - frtHours * HOUR, frtHours, frtTargetHours: 12, breach, cause: "splice", causeLabel: "Splice or closure failure" });
  return {
    now: NOW,
    services: [svc("S1", "WB-MS-01", ["MS-RY-01"], 30_000), svc("S2", "WB-MS-01", null, 10_000), svc("S3", "WB-MS-01", ["MS-RY-01"], 20_000)],
    incidents: [{ id: "MI-26-900", title: "A cut on WB-MS-01", segment: "WB-MS-01", cause: "excavation", restoredAt: NOW - 2 * DAY, durationH: 3.2, servicesDown: 40, clients: 6, clientIds: ["ACC-QIIB"], creditsQar: 2000 }],
    tickets: [fault("TT-1", NOW - DAY, 4, false), fault("TT-2", NOW - DAY, 20, true), fault("TT-3", from - DAY, 3, false)],
    orders: [{ id: "SO-1", client: "ACC-QIIB", title: "QIIB · branch link", status: "completed", rfsAt: NOW - 3 * DAY, committedAt: NOW + 2 * DAY, rfsBuilding: true, supplyDays: 6 }, { id: "SO-2", client: "ACC-QIIB", title: "QIIB · new site", status: "completed", rfsAt: NOW - 4 * DAY, committedAt: NOW - 5 * DAY, rfsBuilding: false, supplyDays: 14 }],
    claims: [{ id: "DC-1", contractor: "Doha Roadworks Co.", segment: "WB-MS-01", closedAt: NOW - DAY, recoveredQar: 12_000 }],
    invoices: [{ id: "INV-1", client: "ACC-QIIB", issuedAt: NOW - 2 * DAY, lines: [{ kind: "late", amount: 640 }, { kind: "mrc", amount: 30_000 }] }],
  };
}
const TELECOM_LIVE = { cards: [{ id: "WF-X", status: "completed", updatedAt: new Date(NOW - HOUR).toISOString(), title: "Save plan", outcome: "Save plan in place", context: { playbook: "ceo.save-plan" }, value: { revenueProtectedQar: 500_000, hoursReturned: 6 } }] };
const ASSURANCE = { findings: [{ id: "RA-TF-ABC123", title: "Unbilled cross-connect", typeLabel: "Unbilled service", status: "recovered", amountQar: 8_000, client: "ACC-QIIB", clientShort: "QIIB", recovery: { closedAt: new Date(NOW - DAY).toISOString(), recoveredQar: 7_500, by: "Amira (AI agent) · WF-ABC123" } }] };
const month = () => W.valueThisMonth(telecomRecords(), { assurance: ASSURANCE, live: TELECOM_LIVE, now: NOW });

const REFERENCE = "Reference figures: set your organisation's own in Admin › AI value & ROI";
const TODAY_HOURS_RULE = "Hours returned: 3 hours for each major incident plus 25 minutes per client told, 45 minutes for each P1/P2 fault, 70 minutes for each order to a ready building (140 with permits and civil works), 2 hours for each damage claim, 90 minutes for each revenue assurance finding and 30 minutes for each late-payment charge";

test("with the defaults, every value line, explanation, projection and rule is today's, to the riyal and the word", () => {
  const v = lines();
  assert.equal(hash(v), "b1122bc6fc6607b2", "the value lines with today's figures, word for word");
  assert.deepEqual([v.created, v.cost, v.total], [132_913, 45_858, 87_055]);
  assert.deepEqual(Object.fromEntries(v.categories.map((c) => [c.key, c.subtotal])), { revenue: 27_150, protected: 12_240, avoided: 69_750, energy: 312, staff: 23_461, aicost: -45_858 });
  assert.deepEqual([line(v, "talks").unit, line(v, "late_checkout").unit, line(v, "warning:chiller-2-bearing").unit, line(v, "model").unit, line(v, "platform").total], [12, 325, 19_200, 0.5, -43_889]);
  const all = lines(1);
  assert.equal(hash(all), "0509096e61ac7c91");
  assert.equal(all.total, 176_505);

  const { expected, fullScale } = V.valueOfRecord(RECORD);
  assert.equal(hash({ perDay: expected.perDay, perYear: expected.perYear, sanity: expected.sanity, summary: expected.summary, assumptions: expected.assumptions, notCounted: expected.notCounted }), "6755234995c1bb94", "the summary, the assumptions and what is left out");
  assert.equal(expected.perYear, 352_955);
  assert.match(expected.summary, /1 in 2 warnings as a real breakdown, 1 in 3 of the extras the agents booked, staff time at QAR 90 an hour/);
  assert.equal(hash(fullScale), "eb27e48958e3d733", "the same hotel at full scale and its Azure bill");
  assert.deepEqual([fullScale.perYear.total, fullScale.azure.usdPerYear, fullScale.azure.platformUsd, fullScale.fullTimeRoles], [4_677_664, 157_022, 48_900, 16]);

  assert.equal(hash(MISSIONS.flatMap((w) => M.missionValue(w))), "b8f4768124f53f2f", "each mission's value");
  assert.deepEqual([M.MODEL_COST_PER_TASK, M.PLATFORM_USD_PER_YEAR, M.QAR_PER_USD, M.STAFF_MINUTES.custom, M.RATES.staffRatePerHour], [0.5, 48_900, 3.64, 30, 90]);
  assert.deepEqual(M.valueInputs(), { group: "value.ledger", title: "The value ledger: rates, times and costs", source: "The product's reference figures", reference: true, changed: [], note: REFERENCE });

  const t = month();
  assert.deepEqual(t.totals, { revenueProtectedQar: 550_000, revenueRecoveredQar: 20_140, creditsAvoidedQar: 14_500, daysSaved: 5, hoursReturned: 21, staffValueQar: 3_024, valueQar: 587_664, missions: 9 });
  assert.equal(t.rules[2], "Credits avoided: QAR 400 for each service a major incident took down, less the credits it still cost, and the first credit band (5% of the monthly charge) on each P1 or P2 fault repaired within its target");
  assert.equal(t.rules[4], `${TODAY_HOURS_RULE}, valued at QAR 2.40 a minute`, "today's rule, with the rate the hours are valued at");
  assert.equal(t.rules[5], REFERENCE);
  assert.equal(W.ninetyDayRules().rules[0], "Engineer and staff hours returned: 3 hours for each major incident plus 25 minutes per client told, 45 minutes for each P1/P2 fault restored, 70 minutes for each order delivered to a ready building (140 with permits and civil works), at QAR 2.40 a minute", "the CEO's 90-day rule as executive.js words it today");
});

test("the organisation's figures reach the value lines, the explanation and the live views at once; Reset brings today's back", async () => {
  await settings.save("value.ledger", { source: "Finance, FY2026 budget", staffRatePerHour: 180, breakdownOneIn: 4, lateUntil18RatePct: 60, tokensIn: 120_000, missionMinutes: [{ mission: "custom", minutes: 60 }, { mission: "guest_request", minutes: 25 }], otherMissionMinutes: 20, warnings: [{ id: "chiller-2-bearing", label: "Chiller 2 bearing wearing out", failure: 80_000, fix: 6_800 }], platform: [{ service: "Microsoft Fabric capacity (F16)", usd: 25_200 }] }, admin);
  const v = lines();
  const talks = line(v, "talks");
  assert.equal(talks.total, 20_160, "840 conversations × 8 min at QAR 180 an hour");
  assert.equal(talks.formula, "8 min × QAR 3");
  assert.match(talks.why, /at QAR 180 an hour/);
  assert.deepEqual(v.categories.find((c) => c.key === "staff").lines.map((l) => l.key), ["talks", "self_checkin", "mission:guest_request", "mission:custom"], "only the kinds of mission the organisation lists");
  assert.equal(line(v, "mission:custom").total, 7 * 180);
  const chiller = line(v, "warning:chiller-2-bearing");
  assert.equal(chiller.unit, Math.round(80_000 / 4 - 6_800));
  assert.equal(chiller.formula, "1/4 × 80,000 − 6,800");
  assert.match(chiller.why, /^1 in 4 such warnings would have become a breakdown costing QAR 80,000 \(the organisation's own estimate\); the planned fix cost QAR 6,800 \(the planned bearing kit and alignment\)/);
  const lift = line(v, "warning:lift-door");
  assert.equal(lift.unit, Math.round(17_000 / 2 / 4), "a kind no longer listed is valued at the AI's own estimate");
  assert.match(lift.why, /the AI's estimate in the record/);
  const late = line(v, "late_checkout");
  assert.equal(late.unit, 370, "2/3 × 150 + 1/3 × 60% of the QAR 1,350 rate");
  assert.match(late.why, /60% of the nightly rate \(QAR 810\) until 18:00/);
  assert.equal(line(v, "model").unit, 0.8, "120,000 input tokens: QAR 0.77, rounded up");
  assert.equal(line(v, "platform").unit, (25_200 * 3.64) / 365);
  assert.match(line(v, "platform").why, /by the organisation's own figures: Microsoft Fabric capacity \(F16\) \$25,200 a year/);

  const { expected, fullScale } = V.valueOfRecord(RECORD);
  assert.match(expected.summary, /1 in 4 warnings as a real breakdown, 1 in 3 of the extras the agents booked, staff time at QAR 180 an hour/);
  const says = Object.fromEntries(expected.assumptions.map((a) => [a.key, a]));
  assert.equal(says.breakdownChance.value, "1 in 4 (25%)");
  assert.equal(says.staffRate.value, "QAR 180 an hour");
  assert.match(says.staffRate.note, /the organisation's own figure/);
  assert.equal(says.minutes.note, "A guest conversation: 8 · a passport check-in: 8 · Designed processes run: 60 · Guest requests arranged end to end: 25 · any other mission: 20");
  assert.equal(says.lateCheckoutFee.value, "QAR 150 or 60% of the rate");
  assert.match(says.aiCost.note, /QAR 0\.80 of AI model tokens per conversation or mission, rounded up; and the Azure platform, \$25,200 a year by the organisation's own figures\./);
  assert.equal(fullScale.azure.platformUsd, 25_200);

  // Every module that reads the rules as objects or numbers sees the saved figures.
  assert.deepEqual([M.RATES.staffRatePerHour, M.ASSUMPTIONS.breakdownChance, M.STAFF_MINUTES.custom, M.STAFF_MINUTES.maintenance, M.WARNINGS["chiller-2-bearing"].failure, M.WARNINGS["chiller-1-bearing"], M.MODEL_COST_PER_TASK, M.PLATFORM_USD_PER_YEAR], [180, 0.25, 60, undefined, 80_000, undefined, 0.8, 25_200]);
  assert.deepEqual(Object.keys(M.STAFF_MINUTES), ["custom", "guest_request"]);
  assert.equal(staffOf("WF-14").amount, 180, "a designed process: 60 minutes at QAR 180 an hour");
  assert.equal(Math.round(staffOf("WF-15").amount), 60, "any other mission: 20 minutes");
  assert.equal(staffOf("WF-14").basis, "60 min at QAR 180 an hour");
  assert.deepEqual(M.valueInputs(), { group: "value.ledger", title: "The value ledger: rates, times and costs", source: "Finance, FY2026 budget", reference: false, changed: ["source", "staffRatePerHour", "missionMinutes", "otherMissionMinutes", "tokensIn", "platform", "breakdownOneIn", "lateUntil18RatePct", "warnings"], note: "Your organisation's figures (Finance, FY2026 budget), set in Admin › AI value & ROI" });

  // Only "whose numbers these are": the reference figures, adopted as the organisation's own.
  await settings.reset("value.ledger");
  assert.equal(hash(lines()), "b1122bc6fc6607b2", "Reset: today's lines again");
  await settings.save("value.ledger", { source: "Finance" }, admin);
  assert.equal(M.valueInputs().note, "Your organisation's figures (Finance), set in Admin › AI value & ROI");
  await settings.save("value.ledger", { source: "The product's reference figures", staffRatePerHour: 100 }, admin);
  assert.equal(M.valueInputs().note, "Your organisation's figures, set in Admin › AI value & ROI", "changed figures without a source");
  await settings.reset("value.ledger");
  assert.equal(M.valueInputs().reference, true);
});

test("the CEO's value rules follow the organisation's minutes, rate and credits", async () => {
  await settings.save("value.telecom", { source: "QNBN Finance", staffRatePerMinute: 3, faultMinutes: 105, creditPerServiceDown: 500, firstCreditBandPct: 10 }, admin);
  const t = month();
  assert.equal(t.totals.hoursReturned, Math.round((180 + 25 * 6 + 105 * 2 + 70 + 140 + 120 + 30 + 90) / 60 + 6));
  assert.equal(t.totals.staffValueQar, Math.round(t.totals.hoursReturned * 60 * 3));
  assert.equal(t.totals.creditsAvoidedQar, 40 * 500 - 2000 + 0.1 * 10_000, "the major incident at QAR 500 a service, and 10% of S2's charge for the fault inside its target");
  assert.equal(t.rules[2], "Credits avoided: QAR 500 for each service a major incident took down, less the credits it still cost, and the first credit band (10% of the monthly charge) on each P1 or P2 fault repaired within its target");
  assert.match(t.rules[4], /105 minutes for each P1\/P2 fault, .* valued at QAR 3\.00 a minute$/);
  assert.equal(t.rules[5], "Your organisation's figures (QNBN Finance), set in Admin › AI value & ROI");
  assert.deepEqual([t.inputs.reference, t.inputs.source], [false, "QNBN Finance"]);
  const ninety = W.ninetyDayRules();
  assert.deepEqual([ninety.staffRatePerMinute, ninety.minutes.fault, ninety.creditPerServiceDown], [3, 105, 500]);
  assert.match(ninety.rules[0], /105 minutes for each P1\/P2 fault restored, .* at QAR 3\.00 a minute$/);
  assert.equal(W.MONTH_RULES.firstCreditBand, 0.1, "the live view of the month's rules");
  await settings.reset("value.telecom");
  assert.equal(month().totals.valueQar, 587_664, "Reset: today's figures again");
});

test("the value ledger's cache follows a change: the record is built again, the figures and their inputs follow, every console is told", async () => {
  const before = await V.valueLedger.history();
  const l1 = await V.valueLedger.ledger();
  assert.equal(await V.valueLedger.history(), before, "the record is kept between reads");
  assert.deepEqual(l1.inputs, M.valueInputs());
  assert.equal(l1.inputs.reference, true);
  assert.equal(l1.rates.staffRatePerHour, 90);
  const staff = (l) => l.last90.categories.find((c) => c.key === "staff").subtotal;
  assert.ok(staff(l1) > 0, "the record has staff time to value");

  let told = 0;
  V.valueLedger.on("change", () => told++);
  await settings.save("value.ledger", { staffRatePerHour: 135, source: "Finance, FY2026 budget" }, admin);
  assert.equal(told, 1, "every console is told");
  const after = await V.valueLedger.history();
  assert.notEqual(after, before, "the record is built again");
  assert.deepEqual(after.counts, before.counts, "from the same record");
  const l2 = await V.valueLedger.ledger();
  assert.equal(l2.rates.staffRatePerHour, 135);
  assert.equal(l2.inputs.note, "Your organisation's figures (Finance, FY2026 budget), set in Admin › AI value & ROI");
  assert.ok(staff(l2) > staff(l1) * 1.45 && staff(l2) < staff(l1) * 1.55, "staff time at QAR 135 an hour instead of 90");
  assert.equal(l2.last90.total, V.valueOfRecord(after).expected.total);
  assert.match(l2.last90.summary, /staff time at QAR 135 an hour/);
  assert.equal((await V.valueLedger.period(30)).inputs.source, "Finance, FY2026 budget");

  await settings.reset("value.ledger");
  assert.equal(told, 2);
  const l3 = await V.valueLedger.ledger();
  assert.deepEqual([l3.last90.total, l3.runRate.perYear, l3.inputs.reference], [l1.last90.total, l1.runRate.perYear, true], "Reset: the figures are today's again");
});
