// V4 unit tests: QNBN's client-service and commercial records (server/qnbn-commercial.js) and their runtime. The
// generator is deterministic and follows the framework agreement's rules; complaints, billing disputes, central office
// access and planned works move under QNBN's guardrails; record steps compile into designed processes; the telecom
// tools answer B2B questions from them. Nothing here reaches Azure or the model, and live changes go to a temp file.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
process.env.QNBN_FILE = path.join(os.tmpdir(), `qnbn-test-${process.pid}.json`);
process.on("exit", () => fs.rmSync(process.env.QNBN_FILE, { force: true }));

const C = await import("../server/qnbn-commercial.js");
const { CLIENTS, DAY, dohaDay, QNBN_ANCHOR } = await import("../server/qnbn-data.js");
const { NETWORK, networkAlong, networkRoute } = await import("../server/network-twin.js");
const { qnbn } = await import("../server/qnbn.js");
const { cleanRecord, recordProblems, RECORD_ACTIONS, settleCredit } = await import("../server/qnbn-actions.js");
const { compile } = await import("../server/orchestrator.js");
const { TELECOM_HANDLERS } = await import("../server/assistant-telecom.js");
const { commercialHistoryRows } = await import("../server/fabric-telecom-commercial.js");

const records = C.buildQnbnRecords({ net: NETWORK, route: networkRoute, along: networkAlong, anchor: QNBN_ANCHOR });
const end = records.end;
const CLIENT_IDS = new Set(CLIENTS.map((c) => c.id));
const unique = (list) => new Set(list).size === list.length;
const sorted = (list) => list.every((x, i) => i === 0 || list[i - 1] <= x);
const H = 3_600_000;

test("generator: deterministic, and every record belongs to a QNBN client (organisations, never guests)", () => {
  const again = C.buildQnbnRecords({ net: NETWORK, route: networkRoute, along: networkAlong, anchor: QNBN_ANCHOR });
  for (const key of ["agreements", "invoices", "disputes", "complaints", "works", "access", "reviews", "claims"]) {
    assert.ok(records[key].length > 0, `${key} generated`);
    assert.equal(JSON.stringify(again[key]), JSON.stringify(records[key]), `${key} deterministic`);
    assert.ok(unique(records[key].map((r) => r.id)), `${key} IDs unique`);
  }
  for (const key of ["agreements", "invoices", "disputes", "complaints", "access", "reviews"]) assert.ok(records[key].every((r) => CLIENT_IDS.has(r.client)), `${key} clients`);
});

test("complaints: traced to events, numbered in date order, with the 1-day acknowledgement and 10-day resolution", () => {
  const list = records.complaints;
  assert.ok(sorted(list.map((c) => c.openedAt)), "opened in ID order");
  assert.ok(sorted(list.map((c) => Number(c.id.split("-")[2]))));
  for (const c of list) {
    assert.ok(C.COMPLAINT_CATEGORIES[c.category], c.category);
    assert.ok(C.SEVERITIES.includes(c.severity));
    assert.ok(c.openedAt >= records.start && c.openedAt < end, `${c.id} in the history`);
    assert.ok(c.ackDueAt > c.openedAt && c.resolveDueAt > c.ackDueAt);
    assert.ok(c.acknowledgedAt >= c.openedAt && (c.resolvedAt == null || c.resolvedAt > c.openedAt));
    assert.equal(c.owner, C.COMPLAINT_CATEGORIES[c.category].owner);
  }
  const lastWeek = list.filter((c) => c.openedAt >= end - 7 * DAY);
  assert.ok(lastWeek.length >= 5, `${lastWeek.length} in the last week`);
  assert.ok(lastWeek.some((c) => C.complaintOpen(c, end + 12 * H)), "some still open");
  assert.ok(list.some((c) => c.relatedType === "ticket") && list.some((c) => c.relatedType === "order") && list.some((c) => c.relatedType === "incident"));
  assert.ok(list.some((c) => c.channel === C.COMPLAINT_CHANNELS[5] && C.escalationOf(c, c.openedAt) === 3), "one came through the CRA");
});

test("complaint status follows its own dates, and escalation follows the 10 working days", () => {
  const t0 = Date.parse("2026-10-04T08:00:00+03:00");
  const c = { openedAt: t0, acknowledgedAt: t0 + 2 * H, investigatingAt: t0 + 5 * H, resolvedAt: t0 + 6 * DAY, closedAt: t0 + 9 * DAY, escalations: [{ level: 1, at: t0 + 5 * DAY }] };
  assert.equal(C.complaintStatus(c, t0 + H), "New");
  assert.equal(C.complaintStatus(c, t0 + 3 * H), "Acknowledged");
  assert.equal(C.complaintStatus(c, t0 + DAY), "Investigating");
  assert.equal(C.complaintStatus(c, t0 + 7 * DAY), "Resolved");
  assert.equal(C.complaintStatus(c, t0 + 10 * DAY), "Closed");
  assert.equal(C.escalationOf(c, t0 + 4 * DAY), 0);
  assert.equal(C.escalationOf(c, t0 + 6 * DAY), 1);
  const plan = C.planComplaint(() => 0.5, t0, "High", C.COMPLAINT_CHANNELS[1], { ackHours: 1, days: 25 });
  assert.deepEqual(plan.escalations.map((e) => e.level), [1, 2], "past 10 and 20 working days: senior management, then the CEOs");
});

test("billing: cut-off on the 27th, invoices due 30 days after issue, lines add up, payments never exceed the invoice", () => {
  const run = C.billingRun(2026, 10);
  assert.equal(dohaDay(run.periodEndAt), "2026-10-27");
  assert.equal(dohaDay(run.periodStartAt), "2026-09-28");
  assert.ok(run.issuedAt > run.periodEndAt && ![5, 6].includes(new Date(run.issuedAt + 3 * H).getUTCDay()), "issued on a working day");
  assert.equal(run.dueAt - run.issuedAt, 30 * DAY);
  for (const inv of records.invoices) {
    const lines = inv.lines.reduce((s, l) => s + l.amount, 0);
    assert.ok(Math.abs(lines - inv.total) < 0.05, `${inv.id} lines`);
    assert.equal(inv.dueAt - inv.issuedAt, 30 * DAY);
    assert.ok(inv.payments.reduce((s, p) => s + p.amount, 0) <= inv.total + 0.05, `${inv.id} payments`);
  }
  assert.ok(records.invoices.every((i) => i.issuedAt <= end), "nothing issued after the history");
});

test("billing: an invoice's state, and late-payment charges only from the 15th day after the due date", () => {
  const issuedAt = Date.parse("2026-08-30T09:00:00+03:00");
  const inv = { total: 100_000, issuedAt, dueAt: issuedAt + 30 * DAY, payments: [{ at: issuedAt + 50 * DAY, amount: 100_000 }] };
  assert.equal(C.invoiceState(inv, issuedAt + 10 * DAY).status, "Open");
  assert.equal(C.invoiceState(inv, issuedAt + 40 * DAY).status, "Overdue");
  assert.equal(C.invoiceState(inv, issuedAt + 40 * DAY).daysOverdue, 10);
  assert.equal(C.invoiceState(inv, issuedAt + 60 * DAY).status, "Paid late");
  assert.ok(C.latePaymentCharge(inv) > 0, "paid 20 days late: charged");
  assert.equal(C.latePaymentCharge({ ...inv, payments: [{ at: issuedAt + 44 * DAY, amount: 100_000 }] }), 0, "paid within 15 days of the due date: no charge");
  const disputed = { ...inv, payments: [{ at: issuedAt + 20 * DAY, amount: 90_000 }], dispute: "BD-T", disputeAmount: 10_000, disputeNoticeAt: issuedAt + 5 * DAY };
  assert.equal(C.invoiceState(disputed, issuedAt + 25 * DAY).status, "Disputed");
});

test("disputes and agreements follow the framework agreement: 30-day notice, five-year terms renewing unless notice a year ahead", () => {
  for (const d of records.disputes) {
    assert.ok(d.noticeAt - d.invoiceIssuedAt <= 30 * DAY, `${d.id} notified within 30 days`);
    assert.ok(d.resolvedAt > d.noticeAt);
  }
  assert.ok(records.disputes.some((d) => C.disputeOpen(d, end + 12 * H)), "some open now");
  const msfa = records.agreements.filter((a) => a.type === "msfa");
  assert.equal(msfa.length, CLIENTS.length, "one framework agreement per client");
  for (const s of records.agreements.filter((a) => a.type === "sfa")) assert.ok(msfa.some((m) => m.id === s.parent), `${s.id} under its MSFA`);
  const a = { type: "msfa", commencedAt: Date.parse("2016-03-10T10:00:00+03:00") };
  const term = C.agreementTerm(a, Date.parse("2026-10-28T10:00:00+03:00"));
  assert.equal(term.renewals, 2);
  assert.equal(dohaDay(term.termEndAt), "2031-03-10");
  assert.equal(dohaDay(term.noticeByAt), "2030-03-10");
  assert.equal(C.agreementStatus(a, Date.parse("2029-12-01T10:00:00+03:00")), "Renewal decision due");
  assert.equal(C.agreementStatus(a, Date.parse("2030-06-01T10:00:00+03:00")), "Renewing (notice date passed)");
});

test("planned works and access: notice in working days, and access only where the client has equipment", () => {
  for (const w of records.works) {
    assert.equal(w.shortNotice, w.noticeWorkingDays < C.MAINTENANCE_RULES.noticeWorkingDays && !w.emergency, `${w.id} short notice`);
    assert.ok(w.windowEndAt > w.windowStartAt && w.notifiedAt < w.windowStartAt);
  }
  assert.ok(records.works.some((w) => w.windowStartAt > end && w.shortNotice), "one upcoming on short notice");
  const present = new Set(records.services.filter((s) => ["COLO", "XC", "CO-CO"].includes(s.product)).flatMap((s) => [`${s.client}|${s.aEnd}`, `${s.client}|${s.bEnd}`]));
  for (const a of records.access) assert.ok(present.has(`${a.client}|${a.site}`), `${a.id}: ${a.client} has equipment at ${a.site}`);
});

test("time helpers: records move by whole days and back to ISO and milliseconds", () => {
  const c = records.complaints[0];
  const moved = C.shiftDeep(c, DAY);
  assert.equal(moved.openedAt, c.openedAt + DAY);
  assert.equal(moved.escalations?.[0]?.at ?? null, c.escalations?.[0] ? c.escalations[0].at + DAY : null);
  assert.equal(moved.subject, c.subject);
  assert.deepEqual(C.msDeep(C.isoDeep(c)), c);
});

test("fabric: the history rows stop at the end of the history and use the tables' columns", () => {
  const rows = commercialHistoryRows(records);
  assert.equal(rows.Complaints.filter((r) => r.Event === "opened").length, records.complaints.length);
  assert.ok(rows.Complaints.every((r) => Date.parse(r.Timestamp) <= end));
  assert.equal(rows.Agreements.length, records.agreements.length);
  assert.ok(rows.Payments.every((p) => p.AmountQar > 0 && Date.parse(p.Timestamp) <= end));
});

test("runtime: complaints are registered, moved and resolved; the views never show what is only planned", async () => {
  await qnbn.load();
  const week = qnbn.complaints({ days: 7 });
  assert.ok(week.total >= 5);
  const now = Date.now();
  for (const c of qnbn.complaints({ limit: 300 }).items) {
    for (const key of ["acknowledgedAt", "investigatingAt", "resolvedAt", "closedAt"]) assert.ok(!c[key] || Date.parse(c[key]) <= now + 1000, `${c.id} ${key} is not in the future`);
  }
  const opened = await qnbn.openComplaint({ client: "Ooredoo", contact: "Vikram Rao", category: "comms", severity: "High", subject: "Test: not kept informed", description: "Test", by: "Test" });
  assert.match(opened.id, /^CMP-\d{2}-\d{4}$/);
  assert.equal(opened.status, "Acknowledged");
  assert.equal(opened.clientName, "Ooredoo");
  assert.equal(opened.contactRole, "Transmission NOC Duty Manager");
  const escalated = await qnbn.updateComplaint(opened.id, { action: "escalate", by: "Test" });
  assert.equal(escalated.escalation, 1);
  const resolved = await qnbn.updateComplaint(opened.id, { action: "resolve", resolution: "Added their NOC to the incident list", rootCause: "Out-of-date contacts", by: "Test" });
  assert.equal(resolved.status, "Resolved");
  assert.equal(resolved.rootCause, "Out-of-date contacts");
  assert.equal(qnbn.entity(opened.id).type, "complaint");
  await assert.rejects(() => qnbn.openComplaint({ client: "Nobody Ltd", subject: "x" }), /Unknown client/);
  await assert.rejects(() => qnbn.updateComplaint(opened.id, { action: "dance" }), /Use action/);
});

test("runtime guardrails: billing disputes within 30 days only, access only where the client has equipment, works move to full notice", async () => {
  const now = Date.now();
  const old = qnbn.invoices({ client: "QIIB", limit: 300 }).items.find((i) => now - Date.parse(i.issuedAt) > 31 * DAY);
  await assert.rejects(() => qnbn.raiseDispute({ invoice: old.id, amount: 100, by: "Test" }), (e) => e.status === 422 && /30 days/.test(e.message));
  const fresh = qnbn.invoices({ client: "QIIB", limit: 300 }).items.find((i) => now - Date.parse(i.issuedAt) <= 29 * DAY && !i.dispute);
  if (fresh) {
    const d = await qnbn.raiseDispute({ invoice: fresh.id, reason: "rate", amount: 500, by: "Test" });
    assert.equal(d.status, "Notified");
    assert.equal(qnbn.invoice(fresh.id).dispute, d.id);
    await assert.rejects(() => qnbn.raiseDispute({ invoice: fresh.id, amount: 100, by: "Test" }), (e) => e.status === 409);
    const settled = await qnbn.updateDispute(d.id, { action: "resolve", outcome: "Credit note issued", by: "Test" });
    assert.ok(settled.creditNote && settled.creditAmount === 500);
  }
  await assert.rejects(() => qnbn.requestAccess({ client: "QIIB", site: "CO-WB", by: "Test" }), (e) => e.status === 422);
  const visit = await qnbn.requestAccess({ client: "Ooredoo", site: "CO-WB", purpose: "Replace a failed line card", by: "Test" });
  assert.equal(visit.status, "Requested");
  assert.equal((await qnbn.decideAccess(visit.id, { decision: "Approved", by: "Test" })).status, "Approved");
  const upcoming = qnbn.works({ upcoming: true }).items.find((w) => w.shortNotice);
  if (upcoming) {
    const moved = await qnbn.rescheduleWork(upcoming.id, { by: "Test" });
    assert.ok(moved.noticeWorkingDays >= 10 && !moved.shortNotice, "moved to the full notice");
  }
  await qnbn.reset();
});

test("record steps: checked before they run, and compiled into a designed process the engine accepts", () => {
  assert.ok(RECORD_ACTIONS["complaint.open"] && RECORD_ACTIONS["dispute.settle"].agentOp === "fee.waive");
  const r = cleanRecord({ action: "complaint.update", id: "CMP-26-0359", step: "resolve", text: "x".repeat(3000), amount: "12", junk: "dropped" });
  assert.equal(r.text.length, 1500);
  assert.equal(r.amount, 12);
  assert.equal(r.junk, undefined);
  assert.deepEqual(recordProblems(r), []);
  assert.match(recordProblems({ action: "complaint.update", id: "CMP-99-9999", step: "resolve" }).join(" "), /not one of QNBN's records/);
  assert.match(recordProblems({ action: "complaint.update", id: "CMP-26-0359", step: "dance" }).join(" "), /moves with/);
  assert.match(recordProblems({ action: "complaint.open", subject: "x" }).join(" "), /needs client/);
  const scenario = compile({ title: "Fix it", summary: "", lead: "frontoffice", customer: null, outcome: null, deliverables: [], etaMinutes: null, steps: [{ n: 1, type: "record", agent: "frontoffice", title: "Register the complaint", record: cleanRecord({ action: "complaint.open", client: "ACC-QE", subject: "Late order", category: "delivery" }) }] }, (key) => key);
  assert.equal(scenario.steps[0].type, "record");
  assert.equal(scenario.steps[0].record.action, "complaint.open");
});

test("telecom tools: complaints, complaint handling and receivables answer B2B questions with references", async () => {
  const refs = [];
  const ctx = { cite: (r) => (refs.push(r), refs.length), data: (text) => String(text ?? "") };
  const week = await TELECOM_HANDLERS.query_network({ view: "complaints", days: 7 }, ctx);
  assert.ok(week.output.total >= 5 && week.output.complaints.length === week.output.total);
  assert.ok(week.output.complaints.every((c) => /^CMP-/.test(c.id) && c.client));
  const stats = await TELECOM_HANDLERS.query_network({ view: "complaint_stats", days: 90 }, ctx);
  assert.ok(stats.output.total >= week.output.total && stats.visuals[0].type === "kpis" && stats.visuals.some((v) => v?.type === "donut"));
  const billing = await TELECOM_HANDLERS.query_network({ view: "billing" }, ctx);
  assert.ok(billing.output.outstandingQar > 0 && billing.visuals[0].type === "kpis" && billing.visuals.some((v) => v?.type === "column"));
  const renewals = await TELECOM_HANDLERS.query_network({ view: "agreements", status: "renewal" }, ctx);
  assert.ok(renewals.output.agreements.every((a) => a.status === "Renewal decision due"));
  assert.ok(refs.every((r) => !/hotel|guest/i.test(`${r.label} ${r.title} ${r.detail}`)), "no hotel words in QNBN's references");
});

test("views never show what is only planned: works not yet notified, actions of reviews not yet held", async () => {
  await qnbn.load();
  const now = Date.now();
  for (const w of qnbn.works({ limit: 200 }).items) {
    if (w.notifiedAt === null) assert.equal(w.noticeWorkingDays, null, `${w.id} notice before it is notified`);
    else assert.ok(Date.parse(w.notifiedAt) <= now + 1000, `${w.id} notified in the future`);
  }
  const scheduled = qnbn.reviews({}).items.filter((r) => r.status === "Scheduled");
  assert.ok(scheduled.length > 0);
  assert.ok(scheduled.every((r) => r.actions.length === 0), "no agreed actions before the meeting");
  assert.ok(records.reviews.filter((r) => r.heldAt > end).every((r) => r.actions.length === 0), "nor in the generated records (Dynamics 365, Fabric)");
});

test("settling a dispute replaces the history's planned settlement: nothing is paid or credited twice", () => {
  const INVOICE = Object.fromEntries(records.invoices.map((i) => [i.id, i]));
  let checked = 0;
  for (const x of records.disputes) {
    const inv = INVOICE[x.invoice];
    const at = x.noticeAt + 2 * 3_600_000;
    if (x.resolvedAt <= at) continue;
    for (const outcome of ["Credit note issued", "Partly upheld", "Charges confirmed"]) {
      const credit = outcome === "Charges confirmed" ? 0 : outcome === "Partly upheld" ? Math.round((x.amount / 2) * 100) / 100 : x.amount;
      const settled = { ...inv, ...C.settledInvoice(inv, x, { credit, creditNote: credit ? "CN-T" : null, now: at, payAt: at + 7 * DAY }) };
      const paid = settled.payments.reduce((s, p) => s + p.amount, 0);
      assert.ok(Math.abs(paid + (settled.credited || 0) - inv.total) < 0.05, `${x.id} settled as ${outcome}: paid ${paid} + credited ${settled.credited} = ${inv.total}`);
      assert.ok(settled.payments.filter((p) => p.dispute === x.id).length <= 1, "one settlement payment");
      checked++;
    }
  }
  assert.ok(checked >= 30, `${checked} settlements checked`);
});

test("live settlements: one credit note number per dispute", async () => {
  await qnbn.load();
  const open = qnbn.disputes({ open: true }).items.filter((x) => !x.live);
  assert.ok(open.length >= 2, "open disputes in the history");
  const [a, b] = open;
  const confirmed = await qnbn.updateDispute(a.id, { action: "resolve", outcome: "Charges confirmed", by: "Test" });
  assert.equal(confirmed.creditNote, null);
  assert.equal(qnbn.invoice(a.invoice).creditNote, null, "no planned credit note left on the invoice");
  const credited = await qnbn.updateDispute(b.id, { action: "resolve", outcome: "Credit note issued", by: "Test" });
  assert.equal(credited.creditAmount, b.amount);
  assert.match(credited.creditNote, new RegExp(`D${b.id.slice(3).replace("-", "")}$`), "the credit note number comes from the dispute");
  const c = open[2];
  if (c) await assert.rejects(() => qnbn.updateDispute(c.id, { action: "resolve", outcome: "Credit note issued", creditAmount: c.amount + 1 }), (e) => e.status === 400 && /between QAR 0/.test(e.message), "a credit above the disputed amount is refused");
  await qnbn.reset();
});

test("a dispute.settle step is checked against the credit it will really give", async () => {
  await qnbn.load();
  const d = qnbn.disputes({ open: true }).items[0];
  assert.equal(settleCredit({ action: "dispute.settle", id: d.id }), d.amount, "no amount: the disputed amount");
  assert.equal(settleCredit({ action: "dispute.settle", id: d.id, outcome: "Partly upheld" }), Math.round((d.amount / 2) * 100) / 100);
  assert.equal(settleCredit({ action: "dispute.settle", id: d.id, outcome: "Charges confirmed" }), 0);
  assert.equal(settleCredit({ action: "complaint.open" }), null);
  assert.match(recordProblems({ action: "dispute.settle", id: "{Dispute}" }).join(" "), /exists now/);
  assert.match(recordProblems({ action: "dispute.settle", id: d.id, amount: d.amount + 1 }).join(" "), /cannot be more/);
  const settled = qnbn.disputes({ open: false, status: "Resolved" }).items[0];
  if (settled) assert.match(recordProblems({ action: "dispute.settle", id: settled.id }).join(" "), /already settled/);
});

test("access requests default to 2 working days ahead (not short), and reopening a complaint clears 'awaiting client'", async () => {
  await qnbn.load();
  const visit = await qnbn.requestAccess({ client: "Ooredoo", site: "CO-WB", by: "Test" });
  assert.equal(visit.leadTimeShort, false);
  const c = await qnbn.openComplaint({ client: "Vodafone", category: "account", subject: "Test reopen", by: "Test" });
  await qnbn.updateComplaint(c.id, { action: "await", by: "Test" });
  await qnbn.updateComplaint(c.id, { action: "resolve", resolution: "Done with the client", by: "Test" });
  const again = await qnbn.updateComplaint(c.id, { action: "reopen", by: "Test" });
  assert.equal(again.status, "Investigating");
  assert.equal(again.awaitingClientAt, null);
  await qnbn.reset();
});

test("telecom day: the network plant's predictions replace the hotel's and the autopilot plans no guests or hotel shifts", async () => {
  const { industry } = await import("../server/industry.js");
  const { fleet } = await import("../server/fleet.js");
  const { autopilot } = await import("../server/autopilot.js");
  const HOTEL = new Set(["Food safety", "Laundry", "Food & beverage", "Guest rooms"]);
  const system = Object.fromEntries(fleet.view().assets.map((a) => [a.id, a.system]));
  const hotelDay = fleet.insights();
  assert.ok(hotelDay.some((i) => HOTEL.has(system[i.assetId])), "the hotel edition keeps its kitchens, laundry and guest rooms");
  assert.ok(hotelDay.every((i) => !i.network), "no network plant in the hotel");
  industry.active = () => industry.pack("telecom");
  try {
    const view = fleet.view();
    assert.ok(view.assets.length > 0 && view.assets.every((a) => a.network), "the fleet is the network plant only (the cache never serves the hotel's)");
    assert.ok(view.assets.every((a) => a.entity?.kind), "each asset points at what the twin shows");
    const plant = fleet.insights();
    assert.ok(plant.length > 0, "the network plant has predictions");
    assert.ok(plant.every((i) => i.network && i.contact && i.team), "with the contractor to call and the team to inform");
    assert.ok(plant.every((i) => !/\b(guests?|rooms?|hotel)\b/i.test(`${i.title} ${i.prediction} ${i.recommendation} ${i.evidence.join(" ")}`)), "in a network operator's words");
    const plan = autopilot.preview("2026-10-29");
    assert.ok(plan.signals.length > 0, "the day has signals");
    assert.deepEqual([...new Set(plan.signals.map((s) => s.kind))].filter((k) => !["designed", "iot"].includes(k)), [], "runbooks and sensor detections only");
    const titles = new Set(plant.map((i) => i.title));
    assert.ok(plan.signals.filter((s) => s.kind === "iot").every((s) => titles.has(s.title)), "detections from the network plant");
  } finally {
    delete industry.active;
  }
  assert.equal(industry.active().id, "hospitality");
  assert.ok(fleet.view().assets.every((a) => !a.network), "back in the hotel, the hotel's plant");
});
