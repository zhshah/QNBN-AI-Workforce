// The CEO's view (server/noc/executive.js, client-health.js, revenue-assurance.js, executive-workforce.js and
// executive-playbooks.js): the client-health score maths and tiers on fixtures, the revenue assurance checks on fixture
// records, recovering a finding, the morning brief's rules-based fallback in English and Arabic, the shape of the
// functions the board pack imports, the CEO's playbooks (every scenario built from the live facts passes the Designer's
// checkScenario), the decisions each agent prepares, the value delivered this month, the growth actions, a recovery
// QNBN Finance approved, and no product or system name on the CEO's page. Nothing here reaches Azure or the AI model;
// state files go to a scratch folder next to this file, removed at the end.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
process.env.CHAT_DEPLOYMENT = "";
const SCRATCH = path.join(import.meta.dirname, `.noc-executive-${process.pid}`);
fs.mkdirSync(SCRATCH, { recursive: true });
process.env.NOC_DATA_DIR = SCRATCH;
process.env.QNBN_FILE = path.join(SCRATCH, "qnbn.json");
process.env.FORESIGHT_FILE = path.join(SCRATCH, "foresight.json");
process.env.HUMAN_LOOP_FILE = path.join(SCRATCH, "human-loop.json");
process.env.ACCESS_FILE = path.join(SCRATCH, "access.json");
process.env.GUARDRAILS_FILE = path.join(SCRATCH, "guardrails.json");
const cleanUp = () => fs.rmSync(SCRATCH, { recursive: true, force: true });
process.on("exit", cleanUp);
after(cleanUp);

const { NETWORK } = await import("../server/network-twin.js");
const { CLIENTS } = await import("../server/qnbn-data.js");
const { qnbn } = await import("../server/qnbn.js");
const H = await import("../server/noc/client-health.js");
const RA = await import("../server/noc/revenue-assurance.js");
const E = await import("../server/noc/executive.js");
const W = await import("../server/noc/executive-workforce.js");
const P = await import("../server/noc/executive-playbooks.js");
const { views } = await import("../server/noc/executive-views.js");
const ER = await import("../server/noc/executive-routes.js");
const CR = await import("../server/noc/client-health-routes.js");
const RR = await import("../server/noc/revenue-assurance-routes.js");
const { checkScenario } = await import("../server/designer.js");
const { AGENTS, CONTACTS } = await import("../server/personas.js");
const { TELECOM } = await import("../server/industry-telecom.js");
await qnbn.load();
E.useLiveValue(null);
W.useWorkforceSource(null);
const sent = [];
RA.useMailer(async (spec) => (sent.push(spec), { id: `M-${sent.length}`, status: "preview", deliveredTo: null, reason: "No sending mailbox is set up" }));

const DAY = 86_400_000;
const HOUR = 3_600_000;
const at = (iso) => Date.parse(iso);
const ARABIC = /[\u0600-\u06FF]/;
const ARABIC_INDIC_DIGITS = /[\u0660-\u0669\u06F0-\u06F9]/;

/** A network twin with nothing wrong, built from the network's own model (the live twin is never touched). */
const quietTwin = { summary: () => ({ kpis: { cells: NETWORK.cells.length, cellsOnAir: NETWORK.cells.length, circuits: NETWORK.circuits.length, availability: 100 }, problems: [], impact: { down: 0, rerouted: 0, criticalDown: 0, creditsAtRiskQar: 0, cellsOffAir: 0, clients: [] }, incidents: [], permits: [] }) };
const cutTwin = { summary: () => ({ ...quietTwin.summary(), problems: [{ id: "WB-MS-01", name: NETWORK.segments.find((s) => s.id === "WB-MS-01").name, status: "cut", faultKm: 1.2 }], impact: { down: 3, rerouted: 2, criticalDown: 1, creditsAtRiskQar: 12_000, cellsOffAir: 0, clients: [{ client: "Ministry of Interior (MoI)", down: 1, rerouted: 0, critical: true }] }, incidents: [{ id: "NI-TEST01", kind: "cut", title: "Fibre cut on WB-MS-01 at 1.2 km", status: "active", clock: "08:40", missionId: null, target: "WB-MS-01" }] }) };

// ---------- client health: the score ----------
test("client health: a client with nothing wrong scores 100 and is healthy", () => {
  const s = H.scoreClient({ availability: 99.99, availabilityTarget: 99.95, mrcQar: 100_000 });
  assert.equal(s.score, 100);
  assert.equal(s.tier, "healthy");
  assert.equal(s.lost, 0);
  assert.equal(s.drivers.length, H.HEALTH_RULES.drivers.length);
  assert.ok(s.drivers.every((d) => d.points === 0));
});

test("client health: each driver's points follow the rules, capped, and the tier follows the score", () => {
  const s = H.scoreClient({ availability: 99.7, availabilityTarget: 99.9, breaches90: 2, majors90: 1, repeatOutages: 3, credits90Qar: 3000, mrcQar: 100_000, complaintsOpen: 2, complaintsEscalated: 1, complaintsOverdue: 1, complaints90: 5, disputesOpen: 1, disputesEscalated: 1, overdueQar: 150_000, oldestOverdueDays: 75, csat: 3.5, nps: 20, renewalDays: 20, growthPct: -2, orders90: 0, pipelineQar: 0 });
  const p = Object.fromEntries(s.drivers.map((d) => [d.key, d.points]));
  assert.equal(p.availability, 8, "0.2 points below the objective × 40");
  assert.equal(p.outages, 14, "2 breaches × 3 + 1 major × 2 + (3 − 1) repeats × 3");
  assert.equal(p.credits, 6, "1% of the quarter's billing: the cap");
  assert.equal(p.complaints, 14, "6 + 4 + 2 + 3 = 15, capped at 14");
  assert.equal(p.disputes, 7);
  assert.equal(p.overdue, 6.5, "1.5 months × 3 + 2 for the oldest over 60 days");
  assert.equal(p.satisfaction, 12, "CSAT 1 point below 4.5 × 7 + 20 NPS points below 40 ÷ 4 = 12");
  assert.equal(p.renewal, 8, "notice date within a month");
  assert.equal(p.growth, 3, "2% down × 1.5");
  assert.equal(s.bonus, 0);
  assert.equal(s.lost, 78.5);
  assert.equal(s.score, 22);
  assert.equal(s.tier, "at_risk");
  for (const d of s.drivers) assert.ok(d.points >= 0 && d.points <= d.max, `${d.key} within 0..${d.max}`);
});

test("client health: growth, orders and a pipeline earn up to 3 points back; tiers at 80 and 60", () => {
  const base = { availability: 99.95, availabilityTarget: 99.95, mrcQar: 50_000, complaintsOpen: 4 };
  assert.equal(H.scoreClient(base).score, 88);
  assert.equal(H.scoreClient({ ...base, growthPct: 4, orders90: 2, pipelineQar: 1 }).score, 91, "+1 for 4% growth, +1 orders, +1 pipeline");
  assert.equal(H.scoreClient({ ...base, growthPct: 40, orders90: 2, pipelineQar: 1 }).bonus, 3, "capped at 3");
  assert.equal(H.tierOf(100), "healthy");
  assert.equal(H.tierOf(80), "healthy");
  assert.equal(H.tierOf(79), "watch");
  assert.equal(H.tierOf(60), "watch");
  assert.equal(H.tierOf(59), "at_risk");
  assert.equal(H.tierOf(0), "at_risk");
  assert.equal(H.exposureOf("healthy"), 0);
  assert.equal(H.exposureOf("watch"), 0.05);
  assert.equal(H.exposureOf("at_risk"), 0.15);
  assert.equal(H.exposureOf("at_risk", 40), 0.225, "half as much again with a renewal within 6 months");
  assert.equal(H.exposureOf("at_risk", 400), 0.15);
});

test("client health on QNBN's records: every client scored, tiers and revenue at risk consistent, actions in plain words", () => {
  const h = H.clientHealth();
  assert.equal(h.clients.length, CLIENTS.length);
  assert.equal(h.totals.healthy + h.totals.watch + h.totals.atRisk, CLIENTS.length);
  for (const c of h.clients) {
    assert.ok(Number.isInteger(c.score) && c.score >= 0 && c.score <= 100, c.id);
    assert.equal(c.tier, H.tierOf(c.score), `${c.id} tier`);
    assert.equal(Math.round(c.drivers.reduce((s, d) => s + d.points, 0) * 10) / 10, c.lost, `${c.id} points add up`);
    assert.equal(c.revenueAtRiskQar, Math.round(c.arrQar * c.exposure), `${c.id} revenue at risk`);
    assert.ok(c.actions.length <= 4 && c.actions.every((a) => typeof a.text === "string" && a.text.length > 20 && a.text.includes(c.short)), `${c.id} actions`);
    assert.ok(c.upsell.every((u) => typeof u.text === "string" && u.valueQar >= 0));
  }
  assert.ok(h.clients.every((c, i) => i === 0 || h.clients[i - 1].score <= c.score), "lowest first");
  assert.ok(h.totals.atRisk >= 1 && h.totals.revenueAtRiskQar > 0, "the records have clients at risk");
  const one = H.clientHealth({ client: "MoPH" }).client;
  assert.equal(one.id, "ACC-MOPH");
  assert.deepEqual(one, h.clients.find((c) => c.id === "ACC-MOPH"));
  assert.throws(() => H.clientHealth({ client: "Nobody at all" }), (e) => e.status === 404);
});

test("segments: colocation by product, GBI international, the operators wholesale, government on the UGN", () => {
  const c = (id) => CLIENTS.find((x) => x.id === id);
  assert.equal(H.segmentOf({ product: "COLO", client: "ACC-OOREDOO" }), "colocation");
  assert.equal(H.segmentOf({ product: "MBH", client: "ACC-OOREDOO" }), "operators");
  assert.equal(H.clientSegment(c("ACC-GBI")), "international");
  assert.equal(H.clientSegment(c("ACC-MOI")), "ugn");
  assert.equal(H.clientSegment(c("ACC-HMC")), "private", "healthcare networks are private fibre networks");
  assert.equal(H.clientSegment(c("ACC-QE")), "private");
  assert.equal(H.clientSegment(c("ACC-QIIB")), "enterprise");
  assert.deepEqual(H.SEGMENTS.map((s) => s.id), ["ugn", "operators", "private", "enterprise", "colocation", "international"]);
});

// ---------- revenue assurance on fixture records ----------
const NOW = at("2026-11-23T09:00:00Z");
function fixture() {
  const svc = (id, client, fields = {}) => ({ id, client, name: `${client.slice(4)} test link ${id.slice(-2)}`, product: "P2P-2", status: "active", criticality: "standard", sla: "Standard", mrc: 8500, nrc: 2100, distanceKm: 4, connections: 1, homes: 0, protection: null, path: ["WB-MS-01"], aEnd: "CO-WB", bEnd: "CO-MS", flagship: false, order: null, activatedAt: at("2025-03-10T06:00:00Z"), ceasedAt: null, ...fields });
  const line = (services, amount) => [{ kind: "recurring", family: "P2P", label: "Recurring charges · Point to Point (tariffs R-02, R-03)", services, amount }];
  const inv = (id, client, period, fields) => ({ id, client, period, periodStartAt: at(`${period === "2026-10" ? "2026-09" : "2026-08"}-27T21:00:00Z`), periodEndAt: at(`${period}-27T21:00:00Z`), issuedAt: at(`${period === "2026-10" ? "2026-11-01" : "2026-09-30"}T06:00:00Z`), dueAt: at(`${period === "2026-10" ? "2026-12-01" : "2026-10-30"}T06:00:00Z`), total: 0, balance: 0, daysOverdue: 0, latePaymentCharge: 0, lastPaymentAt: null, disputed: 0, live: false, payments: [], ...fields });
  const ticket = (id, fields) => ({ id, client: "ACC-QIIB", service: "QN-P2P-90002", services: ["QN-P2P-90002"], product: "P2P-2", priority: "P2", cause: "splice", causeLabel: "Splice or closure failure", detectedBy: "RFTS (automatic)", title: `Link down: test fault ${id}`, segment: "WB-MS-01", openedAt: NOW - 20 * DAY, restoredAt: NOW - 20 * DAY + 13 * HOUR, frtHours: 13, frtTargetHours: 12, slaProfile: "Enhanced", outage: true, excused: false, breach: false, hoursOver: 0, creditQar: 0, status: "resolved", incident: null, ...fields });
  return {
    now: NOW,
    shift: 0,
    services: [
      svc("QN-P2P-90001", "ACC-QIIB", { activatedAt: at("2026-10-20T06:00:00Z"), order: "SO-26-9001" }),
      svc("QN-P2P-90002", "ACC-QIIB"),
      svc("QN-P2P-90003", "ACC-QIIB", { status: "ceased", ceasedAt: at("2026-10-20T06:00:00Z") }),
      svc("QN-P2P-90004", "ACC-QIIB", { status: "ceased", ceasedAt: at("2026-10-05T06:00:00Z") }),
      svc("QN-P2P-90005", "ACC-DUKHAN", { mrc: 6000 }),
      svc("QN-P2P-90006", "ACC-DUKHAN", { mrc: 30_000, flagship: true, sla: "Critical", criticality: "critical" }),
      svc("QN-P2P-90007", "ACC-DUKHAN", { mrc: 1, distanceKm: 4.95 }),
      svc("QN-P2P-90008", "ACC-ASPIRE", { mrc: 5000, distanceKm: 3.2 }),
    ],
    invoices: [
      inv("INV-2610-9001", "ACC-QIIB", "2026-10", { total: 17_000, balance: 17_000, lines: line(2, 17_000) }),
      inv("INV-2609-9002", "ACC-QIIB", "2026-09", { total: 25_500, latePaymentCharge: 500, lastPaymentAt: at("2026-11-20T09:00:00Z"), lines: line(3, 25_500) }),
      inv("INV-2609-9003", "ACC-DUKHAN", "2026-09", { dueAt: NOW - 45 * DAY, total: 100_000, balance: 100_000, daysOverdue: 45, lines: line(3, 100_000) }),
    ],
    tickets: [
      ticket("TT-26-90001", { creditQar: 4608, breach: true, hoursOver: 0.9 }),
      ticket("TT-26-90002", { cause: "rodent", causeLabel: "Rodent damage in a duct", creditQar: 1100, breach: true, hoursOver: 0.6, segment: "MS-RY-01" }),
      ticket("TT-26-90003", { cause: "excavation", causeLabel: "Third-party excavation" }),
      ticket("TT-26-90004", { cause: "excavation", causeLabel: "Third-party excavation" }),
      ticket("TT-26-90005", { cause: "excavation", causeLabel: "Third-party excavation", segment: "MS-RY-01" }),
      ticket("TT-26-90006", { cause: "excavation", causeLabel: "Third-party excavation", openedAt: NOW - 3 * DAY, restoredAt: NOW - 3 * DAY + 6 * HOUR }),
    ],
    incidents: [],
    claims: [{ id: "DC-26-901", ticket: "TT-26-90004", incident: null, permit: "DP-26-9001", claimQar: 18_000, recoveredQar: 0, status: "Raised", outcome: null, closedAt: null }],
    permits: [{ id: "DP-26-9001", authority: "Ashghal", holder: "Ashghal · road upgrade", project: "Road upgrade on Corniche Street", segment: "WB-MS-01", km: 1.2, startsAt: NOW - 40 * DAY, endsAt: NOW - 10 * DAY, distanceM: 6 }],
    agreements: [{ id: "MSFA-ASPIRE", type: "msfa", client: "ACC-ASPIRE", title: "Master Services Framework Agreement · Aspire", status: "Renewal decision due", edition: "Original agreement, aligned to the 2024 MSFA", noticeByAt: NOW + 10 * DAY, termEndAt: NOW + 375 * DAY, monthlyValue: 5000 }],
    complaints: [{ id: "CMP-26-9001", client: "ACC-QIIB", category: "credit", rootCause: "Credit raised against the wrong circuit ID", related: "INV-2609-9002", relatedType: "invoice", compensationQar: 4608, open: false }],
    disputes: [],
    jobs: [],
  };
}
const byType = (list, type) => list.filter((f) => f.type === type);

test("revenue assurance: services live but not billed and billing after a service ceased, from the invoice's lines", () => {
  const f = RA.findingsFrom(fixture());
  const [unbilled] = byType(f, "unbilled");
  assert.ok(unbilled, "found");
  assert.equal(unbilled.client, "ACC-QIIB");
  assert.equal(unbilled.amountQar, 4250, "8 of 30 days of QN-P2P-90001 and the last 7 days of QN-P2P-90004 at QAR 8,500");
  assert.deepEqual(unbilled.refs.services.slice().sort(), ["QN-P2P-90001", "QN-P2P-90004"]);
  assert.ok(unbilled.evidence.some((e) => e.startsWith("Invoice INV-2610-9001")));
  assert.ok(unbilled.evidence.some((e) => e.includes("bills 2 services for QAR 17,000")));
  assert.ok(unbilled.evidence.some((e) => e.includes("QN-P2P-90001") && e.includes("SO-26-9001")));
  const [ceased] = byType(f, "ceased");
  assert.equal(ceased.amountQar, 2267, "8 days after it ceased");
  assert.deepEqual(ceased.refs.services, ["QN-P2P-90003"]);
  assert.equal(ceased.direction, "overbilling");
  assert.equal(byType(f, "unbilled").length, 1, "September reconciles: nothing found on it");
});

test("revenue assurance: charges off the tariff, and legacy prices at a renewal's notice date", () => {
  const f = RA.findingsFrom(fixture());
  const tariff = byType(f, "tariff");
  assert.equal(tariff.length, 1, "the sub-framework premium and the band edge are left alone");
  assert.equal(tariff[0].refs.service, "QN-P2P-90005");
  assert.equal(tariff[0].monthlyQar, 2500);
  assert.equal(tariff[0].amountQar, 30_000, "12 months of the gap to QAR 8,500 (R-02, under 5 km)");
  assert.ok(tariff[0].recurring);
  const [renewal] = byType(f, "renewals");
  assert.equal(renewal.refs.agreement, "MSFA-ASPIRE");
  assert.deepEqual(renewal.refs.services, ["QN-P2P-90008"]);
  assert.equal(renewal.amountQar, 42_000);
  assert.ok(renewal.title.includes("notice date in 10 days"));
  assert.ok(!tariff.some((x) => x.refs.service === "QN-P2P-90008"), "counted once, under its renewal");
  const check = RA.tariffCheck({ product: "P2P-2", distanceKm: 12, connections: 1, mrc: 42_300 }, { education: false });
  assert.equal(check.tariff, 42_300);
  assert.equal(check.off, false);
  assert.equal(RA.tariffCheck({ product: "P2P-2", distanceKm: 31, connections: 1, mrc: 1 }, {}), null, "over 30 km is a project analysis");
});

test("revenue assurance: avoidable credits, damage claims not raised and late-payment charges not applied", () => {
  const f = RA.findingsFrom(fixture());
  const credits = byType(f, "credits");
  assert.deepEqual(credits.map((x) => x.refs.ticket).sort(), ["TT-26-90001", "TT-26-90002"]);
  assert.equal(credits.find((x) => x.refs.ticket === "TT-26-90001").amountQar, 4608, "raised on the wrong circuit: paid twice");
  assert.ok(credits.find((x) => x.refs.ticket === "TT-26-90002").title.includes("36 minutes"), "a rodent repair 36 minutes late");
  const claims = byType(f, "claims");
  assert.deepEqual(claims.map((x) => x.refs.ticket), ["TT-26-90003"], "claimed, no permit and too recent are left out");
  assert.equal(claims[0].refs.permit, "DP-26-9001");
  assert.ok(claims[0].amountQar >= 6000 + 1500 && claims[0].amountQar <= 22_000 + 4200);
  const late = byType(f, "late");
  assert.equal(late.find((x) => x.client === "ACC-QIIB").amountQar, 500, "paid late, on no invoice since");
  assert.equal(late.find((x) => x.client === "ACC-DUKHAN").amountQar, 563, "QAR 100,000 for 30 days past the grace period at 6.85% a year");
  for (const x of f) {
    assert.match(x.id, /^RA-[A-Z]{2}-[0-9A-Z]{6}$/);
    assert.ok(x.amountQar >= 250 && x.evidence.length >= 2 && x.owner.team && x.owner.agent && x.action, x.id);
  }
  assert.deepEqual(RA.findingsFrom(fixture()).map((x) => x.id), f.map((x) => x.id), "the same IDs every time");
  assert.equal(new Set(f.map((x) => x.id)).size, f.length);
});

test("revenue assurance: recovering a finding puts it in recovery, Amira emails finance, and it survives a reload", async () => {
  await RA.reset();
  const data = fixture();
  const r = RA.revenueAssurance({ data, now: NOW });
  assert.equal(r.totals.findings, r.findings.length);
  assert.equal(r.totals.open, r.findings.length);
  assert.equal(r.byType.length, 7);
  const target = r.findings.find((x) => x.type === "tariff");
  const before = sent.length;
  const out = await RA.recover(target.id, { by: "Noor Al-Jaber", data, now: NOW });
  assert.equal(out.finding.status, "in_recovery");
  assert.equal(out.email.status, "preview");
  assert.equal(sent.length, before + 1);
  assert.equal(sent.at(-1).agentKey, "finance", "Amira sends it");
  assert.match(sent.at(-1).to.name, /Finance/);
  assert.ok(sent.at(-1).blocks.some((b) => b.type === "list" && b.items.length === target.evidence.length));
  await assert.rejects(RA.recover(target.id, { by: "Noor Al-Jaber", data, now: NOW }), (e) => e.status === 409);
  await assert.rejects(RA.recover("RA-XX-NOTHER", { data, now: NOW }), (e) => e.status === 404);
  const mid = RA.revenueAssurance({ data, now: NOW });
  assert.equal(mid.totals.inRecovery, 1);
  assert.equal(mid.totals.inRecoveryQar, target.amountQar);
  await RA.resolve(target.id, { by: "QNBN Finance", outcome: "recovered", amountQar: 12_000, data, now: NOW });
  await RA.load();
  const after = RA.revenueAssurance({ data, now: NOW });
  const done = after.findings.find((x) => x.id === target.id);
  assert.equal(done.status, "recovered");
  assert.equal(done.recovery.recoveredQar, 12_000);
  assert.equal(after.totals.recoveredQar, 12_000);
  assert.ok(fs.existsSync(path.join(SCRATCH, "noc-revenue-assurance.json")), "kept in the NOC data folder");
  // Email that cannot be sent never stops a recovery.
  RA.useMailer(async () => {
    throw new Error("Exchange Online is not set up");
  });
  const other = after.findings.find((x) => x.status === "open");
  const failed = await RA.recover(other.id, { data, now: NOW });
  assert.equal(failed.finding.status, "in_recovery");
  assert.equal(failed.email.status, "not sent");
  assert.ok(failed.email.would.subject.includes(other.id));
  RA.useMailer(async (spec) => (sent.push(spec), { id: `M-${sent.length}`, status: "preview", deliveredTo: null }));
  await RA.reset();
  assert.equal(RA.revenueAssurance({ data, now: NOW }).totals.inRecovery, 0);
});

test("revenue assurance on QNBN's records: totals add up and every finding is explained", () => {
  const r = RA.revenueAssurance();
  assert.ok(r.findings.length > 0);
  assert.equal(r.totals.foundQar, Math.round(r.findings.reduce((s, f) => s + f.amountQar, 0)));
  assert.equal(r.totals.findings, r.byType.reduce((s, t) => s + t.count, 0));
  assert.ok(r.findings.every((f) => f.evidence.length && f.owner?.team && Number.isFinite(f.amountQar)));
  assert.ok(r.recoveredThisYear.totalQar >= r.recoveredThisYear.claimsQar);
});

// ---------- the CEO's summary and the morning brief ----------
test("executiveSummary: the shape the board pack reads, plain JSON", async () => {
  const s = await E.executiveSummary({ twin: quietTwin, liveValue: null });
  assert.deepEqual(JSON.parse(JSON.stringify(s)), s, "plain JSON");
  for (const key of ["mrrQar", "arrQar", "ytdQar", "ytdPlanQar", "availability30", "revenueAtRiskQar", "aiValueQar", "pipelineQar"]) assert.ok(Number.isFinite(s.headline[key]), key);
  assert.equal(s.headline.arrQar, s.headline.mrrQar * 12);
  assert.equal(s.revenue.months.length, 12);
  assert.deepEqual(s.revenue.segments.map((x) => x.id), H.SEGMENTS.map((x) => x.id));
  assert.equal(s.revenue.ytd.actualQar, Math.round(s.revenue.segments.reduce((a, x) => a + x.ytd, 0)));
  assert.ok(s.revenue.months.filter((m) => !m.future).every((m) => m.actualTotal > 0 && m.planTotal > 0));
  const again = await E.executiveSummary({ twin: quietTwin, liveValue: null });
  assert.deepEqual(again.revenue.months.map((m) => m.plan), s.revenue.months.map((m) => m.plan), "a deterministic plan");
  assert.ok(s.pipeline.open > 0 && s.pipeline.weightedQar <= s.pipeline.valueQar);
  assert.ok(["r5", "r6"].every((k) => s.service.quarter[k].target > 0));
  assert.ok(s.service.majors90.every((m) => ["high", "medium", "low"].includes(m.risk)));
  assert.equal(s.programmes.length, 6);
  assert.deepEqual(s.programmes.map((p) => p.id), ["5g", "ugn", "c2c", "events", "gbi", "macc"]);
  assert.ok(s.programmes.every((p) => ["green", "amber", "red"].includes(p.rag) && p.status && p.nameAr && Array.isArray(p.kpis)));
  assert.ok(s.decisions.length >= 1 && s.decisions.every((d) => d.en && ARABIC.test(d.ar)));
  assert.ok(s.aiValue.hoursReturned > 0 && s.aiValue.mttr.recentH > 0);
  assert.equal(s.service.live.incidents.length, 0);
});

test("the morning brief by rules, in English and in Arabic: 5 to 7 bullets, digits, right to left", async () => {
  const s = await E.executiveSummary({ twin: cutTwin, liveValue: null });
  const en = E.ruleBrief(s, "en");
  const ar = E.ruleBrief(s, "ar");
  for (const b of [en, ar]) {
    assert.ok(b.bullets.length >= 5 && b.bullets.length <= 7, `${b.lang}: ${b.bullets.length} bullets`);
    assert.ok(b.bullets.every((x) => E.BRIEF_AREAS.includes(x.area) && x.text.length > 20));
    assert.equal(b.source, "rules");
    assert.deepEqual([...new Set(b.bullets.map((x) => x.area))].sort(), [...E.BRIEF_AREAS].sort(), `${b.lang}: network, customers, money, risks and decisions`);
  }
  assert.equal(en.dir, "ltr");
  assert.ok(en.bullets.every((x) => !ARABIC.test(x.text)));
  assert.match(en.headline, /^Good morning, Eng\. Ahmad/);
  assert.ok(en.bullets[0].text.includes("WB-MS-01"), "the cut on the twin leads the network bullet");
  assert.equal(ar.dir, "rtl");
  assert.ok(ar.headline.startsWith("صباح الخير"));
  assert.ok(ar.bullets.every((x) => ARABIC.test(x.text) && /\d/.test(x.text) && !ARABIC_INDIC_DIGITS.test(x.text)), "Arabic, with its numbers as digits");
  assert.ok(ar.bullets[0].text.includes("قطع في كابل الألياف WB-MS-01"));
  assert.ok(ar.bullets.some((x) => x.text.includes("ريال قطري")));
});

test("the morning brief is kept for the day and written again on refresh", async () => {
  await E.reset();
  assert.equal(E.cachedBrief("ar"), null);
  const first = await E.morningBrief({ lang: "ar", twin: quietTwin, liveValue: null, ai: false });
  assert.equal(first.lang, "ar");
  assert.equal(first.source, "rules");
  assert.equal(E.cachedBrief("ar"), first);
  assert.equal(await E.morningBrief({ lang: "ar", twin: quietTwin }), first, "the day's brief, not a new one");
  const en = await E.morningBrief({ lang: "en", twin: quietTwin, liveValue: null, ai: false });
  assert.equal(en.lang, "en");
  const fresh = await E.morningBrief({ lang: "ar", refresh: true, twin: quietTwin, liveValue: null, ai: false });
  assert.notEqual(fresh, first);
  const kept = JSON.parse(fs.readFileSync(path.join(SCRATCH, "noc-executive.json"), "utf8"));
  assert.deepEqual(Object.keys(kept.briefs).sort(), [`${fresh.day}|ar`, `${fresh.day}|en`]);
  await E.reset();
  assert.equal(E.cachedBrief("en"), null);
});

// ---------- the AI views and the routes ----------
test("the AI views answer from the same functions, with references and visuals", async () => {
  const cites = [];
  const ctx = { cite: (ref) => (cites.push(ref), `[${cites.length}]`), data: (text) => text };
  for (const [name, view] of Object.entries(views)) {
    assert.match(view.describe, new RegExp(`^${name}: `));
    const out = await view.run({}, ctx);
    assert.ok(out.output.ref, `${name} cites`);
    assert.ok(out.visuals.length >= 2 && out.visuals.every((v) => v && v.type), `${name} visuals`);
    assert.ok(Number.isInteger(out.rows));
  }
  const one = await views.client_health.run({ client: "Vodafone" }, ctx);
  assert.equal(one.output.client.name, "Vodafone Qatar");
  assert.ok(one.output.drivers.length && one.output.actions.length);
  assert.ok((await views.client_health.run({ client: "No such client" }, ctx)).error);
  const atRisk = await views.client_health.run({ status: "at risk" }, ctx);
  assert.ok(atRisk.output.clients.every((c) => c.tier === "At risk"));
  const ra = await views.revenue_assurance.run({}, ctx);
  const first = await views.revenue_assurance.run({ id: ra.output.findings[0].id }, ctx);
  assert.equal(first.output.finding.id, ra.output.findings[0].id);
});

test("routes and services: under /api/noc/, POSTs with a permission, the services the app loads", () => {
  // The CEO dashboard's own routes carry its permission (a function: Admin › Dashboards may restrict or open it).
  const PERMS = new Set(["view.operations", "missions.start", "missions.manage", "missions.approve", "messages.send", "demo.reset", "dashboard.executive"]);
  const permissionOf = (r) => (typeof r.permission === "function" ? r.permission() : r.permission);
  for (const r of [...ER.routes, ...CR.routes, ...RR.routes]) {
    assert.ok(r.path.startsWith("/api/noc/") && typeof r.handler === "function" && r.label, r.path);
    if (r.method !== "GET") assert.ok(PERMS.has(permissionOf(r)), `${r.method} ${r.path} permission`);
  }
  assert.equal(permissionOf(ER.routes.find((r) => r.path === "/api/noc/executive")), "dashboard.executive");
  assert.deepEqual(ER.routes.map((r) => `${r.method} ${r.path}`), ["GET /api/noc/executive", "POST /api/noc/executive/brief"]);
  assert.ok(RR.routes.some((r) => r.method === "POST" && r.path === "/api/noc/revenue/assurance/:findingId/recover" && r.permission === "missions.start"));
  for (const s of [ER.service, RR.service]) {
    assert.ok(s.name && typeof s.load === "function" && typeof s.start === "function" && typeof s.reset === "function" && typeof s.events?.on === "function");
  }
  assert.deepEqual([ER.service.name, RR.service.name], ["executive", "revenue-assurance"]);
  const html = RR.assuranceReport(RA.revenueAssurance({ data: fixture(), now: NOW }));
  assert.match(html, /^<!doctype html>/);
  assert.ok(html.includes("/brand/qnbn-wordmark.png") && html.includes("@media print"));
});

// ---------- the CEO's playbooks: real missions from the live facts ----------
const PRODUCT_NAMES = /Microsoft Fabric|\bFabric\b|Dynamics 365|Dataverse|\bKQL\b|Foundry|\bAzure\b|Sentinel|Defender|Power BI|\bGPT|OpenAI|Copilot|\bEntra\b|Microsoft Teams|Eventhouse|Lakehouse|\btokens?\b/;
/** The edition's specialists and people, as the running app has them, for the Designer's checks (then taken away). */
function withEdition(fn) {
  const agents = [];
  const contacts = [];
  for (const sp of TELECOM.specialists) if (!AGENTS[sp.ref]) (AGENTS[sp.ref] = { key: sp.ref, name: sp.name, title: sp.title, custom: true }), agents.push(sp.ref);
  for (const c of TELECOM.contacts) if (!CONTACTS[c.key]) (CONTACTS[c.key] = { key: c.key, name: c.name, role: c.role, organisation: c.organisation, email: c.email ?? null }), contacts.push(c.key);
  const before = new Set(Object.keys(CONTACTS));
  const done = () => {
    for (const k of agents) delete AGENTS[k];
    for (const k of contacts) delete CONTACTS[k];
    for (const k of Object.keys(W.CEO_PEOPLE)) if (!before.has(k)) delete CONTACTS[k];
  };
  return Promise.resolve()
    .then(fn)
    .finally(done);
}
const stepsOf = (s, type) => s.steps.filter((x) => x.type === type);

test("the CEO's playbooks: labels, agents, the CEO's area, contexts and the value each mission is worth", () => {
  assert.deepEqual(Object.keys(P.playbooks).sort(), ["ceo.cra-submission", "ceo.meeting-brief", "ceo.pursue", "ceo.recover-revenue", "ceo.save-plan"]);
  for (const [id, p] of Object.entries(P.playbooks)) {
    assert.ok(p.label && p.describe.length > 40 && p.area === "ceo" && p.agents.length >= 1, id);
    assert.equal(typeof p.build, "function", id);
    assert.ok(!PRODUCT_NAMES.test(`${p.label} ${p.describe}`), `${id} speaks business`);
  }
  assert.deepEqual(P.playbooks["ceo.save-plan"].context({ client: "Vodafone" }), { kind: "client", id: "ACC-VODAFONE", label: "Save plan for Vodafone Qatar", service: "operators", client: "ACC-VODAFONE" });
  assert.equal(P.playbooks["ceo.meeting-brief"].context({ client: "ACC-MOPH" }).kind, "meeting");
  assert.equal(P.playbooks["ceo.recover-revenue"].context({}).id, "top");
  assert.equal(P.playbooks["ceo.recover-revenue"].context({ findings: ["RA-TF-AAAAAA"] }).id, "RA-TF-AAAAAA");
  assert.match(P.playbooks["ceo.cra-submission"].context({}).id, /^QoS-Q[1-4]-\d{4}$/);
  const save = P.playbooks["ceo.save-plan"].value({ client: "ACC-VODAFONE" });
  assert.equal(save.revenueProtectedQar, H.clientHealth({ client: "ACC-VODAFONE" }).client.revenueAtRiskQar, "a save plan protects the client's revenue at risk");
  const rec = P.playbooks["ceo.recover-revenue"].value({});
  assert.equal(rec.revenueRecoveredQar, Math.round(P.recoveryFindings({}).reduce((s, f) => s + f.amountQar, 0)));
  for (const p of Object.values(P.playbooks)) for (const k of ["revenueProtectedQar", "revenueRecoveredQar", "creditsAvoidedQar", "daysSaved", "hoursReturned"]) assert.ok(Number.isFinite(p.value({ client: "ACC-VODAFONE", opportunity: "x" })[k]), k);
});

test("ceo.save-plan: Lina and Layla read the account, the account manager gets the task, the client the review, Amira the goodwill, the CEO approves above the limit", async () => {
  await withEdition(async () => {
    const h = H.clientHealth().clients.filter((c) => c.tier !== "healthy").sort((a, b) => b.revenueAtRiskQar - a.revenueAtRiskQar)[0];
    const s = await P.playbooks["ceo.save-plan"].build({ client: h.id }, { now: Date.now() });
    const { scenario } = checkScenario(s, "SC-0000C1");
    assert.equal(scenario.leadAgent, "lina");
    const agents = new Set(scenario.steps.map((x) => x.agent).filter(Boolean));
    for (const a of ["lina", "concierge", "finance"]) assert.ok(agents.has(a), a);
    const [task] = stepsOf(scenario, "human");
    assert.equal(task.to, W.kamContactOf(CLIENTS.find((c) => c.id === h.id)), "the client's key account manager");
    assert.ok(CONTACTS[task.to]?.name, "a real person in the contacts");
    assert.equal(task.capture, "Account manager's note");
    const [email] = stepsOf(scenario, "email");
    assert.equal(email.to, CLIENTS.find((c) => c.id === h.id).contact, "the client's own representative");
    assert.match(email.subject, /^Service review with QNBN on /);
    const plan = P.savePlanOf({ c: CLIENTS.find((c) => c.id === h.id), d: H.snapshot({}), x: H.clientFacts(CLIENTS.find((c) => c.id === h.id), H.snapshot({})), h });
    const approval = stepsOf(scenario, "approval")[0] ?? null;
    if (plan.goodwillQar > W.GOODWILL_LIMIT_QAR) {
      assert.ok(approval, "goodwill above the limit waits for the CEO");
      assert.equal(approval.amount, plan.goodwillQar);
      assert.match(approval.title, /^grant .+ a goodwill credit with Eng\. Ahmad's sign-off$/, "reads after “Amira asks to”");
      assert.ok(approval.signOff);
    } else assert.equal(approval, null, "within Amira's limit, nobody else approves");
    assert.ok(scenario.steps.filter((x) => x.type === "end").length >= 2, "done, and needs a person when the account manager can't");
    assert.ok(!PRODUCT_NAMES.test(JSON.stringify(scenario)), "no product names in the mission");
  });
});

test("the save plan's goodwill: the first credit band on the circuits a repeat route hits, capped, the CEO above the limit", () => {
  const c = CLIENTS.find((x) => x.id === "ACC-QIIB");
  const svc = (id, mrc) => ({ id, client: c.id, mrc, status: "active" });
  const base = { c, d: { services: [svc("S1", 200_000), svc("S2", 150_000)] }, h: { upsell: [], tierLabel: "At risk" } };
  const x = { repeat: { count: 3, segment: "WB-MS-01", unprotected: ["S1", "S2"] }, openComplaints: [], disputes: [], daysToNotice: null, availability: 99.99, availabilityTarget: 99.95, credits90: 0, mrc: 400_000 };
  const big = P.savePlanOf({ ...base, x }, { now: NOW });
  assert.equal(big.goodwillQar, 17_500, "5% of QAR 350,000");
  assert.equal(big.needsCeo, false);
  const many = P.savePlanOf({ ...base, d: { services: [svc("S1", 900_000), svc("S2", 800_000)] }, x }, { now: NOW });
  assert.equal(many.goodwillQar, P.GOODWILL_CAP_QAR, "capped");
  assert.equal(many.needsCeo, true);
  const none = P.savePlanOf({ ...base, x: { ...x, repeat: null } }, { now: NOW });
  assert.equal(none.goodwillQar, 0);
  assert.ok(none.points.at(-1).includes("quarterly service review"));
  assert.match(big.reviewText, /^(Sunday|Monday|Tuesday|Wednesday|Thursday) \d{1,2} \w+ at 10:00$/, "a working day, 10:00 Doha");
});

test("ceo.meeting-brief, ceo.pursue, ceo.recover-revenue and ceo.cra-submission: each passes the Designer's checks with its cast", async () => {
  await withEdition(async () => {
    const now = Date.now();
    const brief = checkScenario(await P.playbooks["ceo.meeting-brief"].build({ client: "Vodafone" }, { now }), "SC-0000C2").scenario;
    assert.deepEqual(stepsOf(brief, "task").map((x) => x.agent), ["aya", "finance", "lina", "lina"], "Aya, Amira and Lina gather the facts");
    assert.equal(stepsOf(brief, "email")[0].to, "c_ceo_office", "emailed to the CEO's office");
    assert.ok(CONTACTS.c_ceo_office?.name, "the CEO's office is in the contacts");
    const renewal = checkScenario(await P.playbooks["ceo.meeting-brief"].build({ client: "ACC-ASPIRE", purpose: "renewal" }, { now }), "SC-0000C3").scenario;
    assert.match(renewal.name, /^Renewal position/);

    const opp = H.snapshot({}).opportunities.find((o) => ["Negotiate", "Propose"].includes(o.stage));
    const pursue = checkScenario(await P.playbooks["ceo.pursue"].build({ opportunity: opp.id }, { now }), "SC-0000C4").scenario;
    assert.ok(stepsOf(pursue, "task").some((x) => x.agent === "lina" && x.title.startsWith("Price")), "Lina quotes");
    assert.ok(stepsOf(pursue, "task").some((x) => x.agent === "frontoffice" && x.title === "Survey the build"), "Reem surveys");
    assert.ok(stepsOf(pursue, "email").length === 1 && stepsOf(pursue, "human").length === 1, "the client is written to and the account manager takes it");
    await assert.rejects(P.playbooks["ceo.pursue"].build({ opportunity: "OP-NOPE" }, { now }), (e) => e.status === 404);

    const findings = P.recoveryFindings({}, { now });
    const recover = checkScenario(await P.playbooks["ceo.recover-revenue"].build({}, { now }), "SC-0000C5").scenario;
    const [fin] = stepsOf(recover, "human");
    assert.equal(fin.id, W.FINANCE_STEP);
    assert.equal(fin.to, "c_finance", "QNBN Finance approves");
    assert.deepEqual(W.findingIdsOf({ data: { scenario: recover } }).sort(), findings.map((f) => f.id).sort(), "the mission names its findings");
    assert.ok(stepsOf(recover, "email").length >= 1 && stepsOf(recover, "email").every((x) => x.agent === "finance"), "Amira tells the clients");

    const cra = checkScenario(await P.playbooks["ceo.cra-submission"].build({}, { now }), "SC-0000C6").scenario;
    assert.equal(stepsOf(cra, "human")[0].to, "c_regulatory", "regulatory affairs reviews");
    assert.match(stepsOf(cra, "approval")[0].title, /^send the Q[1-4] \d{4} QoS submission to the CRA with Eng\. Ahmad's sign-off$/, "the CEO approves");
    assert.equal(stepsOf(cra, "partner")[0].partner, "cra-reporting", "filed with the CRA's agent over A2A");
    assert.match(stepsOf(cra, "task")[0].detail, /R5: [\d.]+% of \d+ orders/);
    const previous = checkScenario(await P.playbooks["ceo.cra-submission"].build({ quarter: "previous" }, { now }), "SC-0000C7").scenario;
    assert.notEqual(previous.name, cra.name, "the last full quarter");
    for (const s of [brief, renewal, pursue, recover, cra]) assert.ok(!PRODUCT_NAMES.test(JSON.stringify(s)), `${s.name}: no product names`);
  });
});

// ---------- the decisions, the save plans, the growth and the value ----------
test("the decisions: each prepared by an agent, with its recommendation and facts in English and Arabic, and the playbook that prepares it", async () => {
  const s = await E.executiveSummary({ twin: cutTwin, liveValue: null, workforce: null });
  assert.ok(s.decisions.length >= 1 && s.decisions.length <= 6);
  for (const d of s.decisions) {
    assert.ok(d.agent?.name && d.agent.title, `${d.kind}: an agent prepared it`);
    assert.ok(d.recommendation?.length > 20 && ARABIC.test(d.recommendationAr ?? ""), `${d.kind}: recommendation`);
    assert.ok(Array.isArray(d.facts) && d.facts.length >= 1 && Array.isArray(d.factsAr), `${d.kind}: facts`);
    if (d.playbook) {
      assert.ok(P.playbooks[d.playbook.id], `${d.kind}: ${d.playbook.id} is a CEO playbook`);
      assert.deepEqual(d.context, P.playbooks[d.playbook.id].context(d.playbook.args), `${d.kind}: the context its missions are filed under`);
    }
    assert.equal(d.mission, null, "no mission runs in the tests");
  }
  const incident = s.decisions.find((d) => d.kind === "incident");
  assert.equal(incident.agent.name, "Rania", "the live incident's client communication is Rania's");
  const client = s.decisions.find((d) => d.kind === "client");
  if (client) assert.equal(client.playbook.id, "ceo.save-plan");
});

test("a mission waiting for the CEO is a decision he can approve inline; a running one shows who is preparing it", async () => {
  const card = (id, playbook, ctx, fields = {}) => ({ id, title: ctx.label, status: "awaiting_approval", statusText: "Waiting for a person", context: { ...ctx, playbook, area: "ceo" }, startedAt: new Date(Date.now() - 600_000).toISOString(), updatedAt: new Date().toISOString(), lead: { key: "finance", name: "Amira", title: "SLA & Regulatory Agent" }, steps: [], cast: { agents: [], people: [], partners: [], customers: [] }, waiting: [], value: null, ...fields });
  const atRisk = H.clientHealth().clients.filter((c) => c.tier === "at_risk").sort((a, b) => b.revenueAtRiskQar - a.revenueAtRiskQar)[0];
  const cards = [
    card("WF-SAVE01", "ceo.save-plan", P.playbooks["ceo.save-plan"].context({ client: atRisk.id }), { waiting: [{ stepKey: "s7", kind: "approval", title: `Amira asks to grant ${atRisk.short} a goodwill credit with Eng. Ahmad's sign-off`, who: "Mariam Al-Sulaiti", amountQar: 60_000, actions: { approve: "approve", decline: "reject" } }], ceoNote: "Amira recommends a goodwill credit of QAR 60,000: the first credit band on the circuits the repeat outages hit." }),
    card("WF-CRA001", "ceo.cra-submission", P.playbooks["ceo.cra-submission"].context({}), { waiting: [{ stepKey: "s3", kind: "approval", title: "Amira asks to send the Q4 2026 QoS submission to the CRA with Eng. Ahmad's sign-off", who: "Mariam Al-Sulaiti", actions: { approve: "approve", decline: "reject" } }], ceoNote: "R5 94.6% (target 95%), R6 100% (target 90%); reviewed by regulatory affairs before it reaches you." }),
    card("WF-BRIEF1", "ceo.meeting-brief", P.playbooks["ceo.meeting-brief"].context({ client: "ACC-ASPIRE" }), { status: "working", statusText: "Aya: The network: Aspire's services" }),
    card("WF-DONE01", "noc.restore", { kind: "incident", id: "NI-1", label: "Restore WB-MS-01" }, { status: "completed", value: { revenueProtectedQar: 0, revenueRecoveredQar: 0, creditsAvoidedQar: 900_000, daysSaved: 0, hoursReturned: 3.2 }, outcome: "Restored Ooredoo's backhaul at Lusail in 3 h 12 min" }),
  ];
  const s = await E.executiveSummary({ twin: quietTwin, liveValue: null, workforce: async () => ({ today: { at: new Date().toISOString(), totals: { running: 2, completed: 1, needsAttention: 0, waitingOnPeople: 2 }, value: null, notable: [], byAgent: [], byService: [], cast: null }, cards }) });
  const save = s.decisions.find((d) => d.kind === "client" && d.ref === atRisk.id);
  assert.equal(save.mission.id, "WF-SAVE01", "the save plan's mission is on the client's decision");
  assert.equal(save.mission.waiting[0].kind, "approval");
  const approval = s.decisions.find((d) => d.kind === "approval");
  assert.equal(approval.mission.id, "WF-CRA001", "a CEO mission waiting for him with no decision of its own comes first");
  assert.equal(s.decisions[0].kind, "approval");
  assert.equal(s.decisions[1].mission?.id, "WF-SAVE01", "then the decisions whose mission waits for him");
  assert.equal(approval.en, "approve Amira's request to send the Q4 2026 QoS submission to the CRA");
  assert.ok(ARABIC.test(approval.ar) && approval.ar.includes("هيئة تنظيم الاتصالات"), "and in Arabic");
  assert.ok(approval.recommendation.includes("R5"), "with the agent's own words");
  assert.ok(!s.decisions.some((d) => d.kind === "approval" && d.mission.id === "WF-SAVE01"), "not listed twice");
  const renewal = s.decisions.find((d) => d.kind === "renewal" && d.context?.id === "ACC-ASPIRE");
  if (renewal) assert.equal(renewal.mission.id, "WF-BRIEF1", "the renewal's brief under way");
  const credits = s.value.figures.find((f) => f.key === "creditsAvoidedQar");
  assert.deepEqual([credits.missions[0].missionId, credits.missions[0].sentence], ["WF-DONE01", "Restored Ooredoo's backhaul at Lusail in 3 h 12 min"], "a completed mission's value counts this month");
  assert.equal(s.workforce.today.totals.running, 2);
  assert.equal(s.headline.missionsRunning, 2);
  // A request that is not a verb reads "Amira asks for approval: …" on the mission card.
  const other = card("WF-OTHER1", "ceo.recover-revenue", P.playbooks["ceo.recover-revenue"].context({}), { waiting: [{ stepKey: "s3", kind: "approval", title: "Amira asks for approval: Back-billing of QAR 642,000 with Eng. Ahmad's sign-off", who: "Mariam Al-Sulaiti", actions: { approve: "approve", decline: "reject" } }] });
  const s2 = await E.executiveSummary({ twin: quietTwin, liveValue: null, workforce: async () => ({ today: null, cards: [other] }) });
  assert.equal(s2.decisions[0].en, "approve Amira's request: back-billing of QAR 642,000");
  assert.ok(s2.decisions[0].ar.includes("استرداد"));
});

test("the save plans, the growth the agents work and what the CEO can ask: from the records, with their playbooks", async () => {
  const s = await E.executiveSummary({ twin: quietTwin, liveValue: null, workforce: null });
  assert.ok(s.saves.length >= 1 && s.saves.length <= 3);
  for (const c of s.saves) {
    assert.notEqual(c.tier, "healthy");
    assert.equal(c.playbook.id, "ceo.save-plan");
    assert.deepEqual(c.context, P.playbooks["ceo.save-plan"].context({ client: c.id }));
    assert.ok(c.plan.points.length >= 1 && c.cast.agents.length === 3 && c.cast.customers.length === 1);
  }
  assert.ok(s.saves.every((c, i) => i === 0 || s.saves[i - 1].revenueAtRiskQar >= c.revenueAtRiskQar), "the largest revenue at risk first");
  assert.equal(s.growth.top.length, Math.min(4, s.pipeline.top.length));
  for (const o of s.growth.top) {
    assert.equal(o.actions.length, 4);
    assert.equal(o.actions.filter((a) => a.state === "now").length, 1, `${o.id}: one thing now`);
    const stage = ["Qualify", "Develop", "Propose", "Negotiate"].indexOf(o.stage);
    assert.equal(o.actions.filter((a) => a.state === "done").length, stage, `${o.id}: done up to its stage`);
    assert.ok(o.actions.some((a) => a.agent.name === "Lina" && /quoted/.test(a.text)) && o.actions.some((a) => a.agent.name === "Reem" && /surveyed|checked/.test(a.text)));
    assert.equal(o.playbook.id, "ceo.pursue");
  }
  assert.deepEqual(s.ask.map((a) => a.id), ["ceo.meeting-brief", "ceo.recover-revenue", "ceo.cra-submission", "ceo.save-plan", "ceo.pursue"]);
  for (const a of s.ask) {
    assert.ok(a.label && a.describe && a.facts && a.agents.length, a.id);
    for (const o of a.picker?.options ?? []) assert.deepEqual(o.context, P.playbooks[a.id].context(o.args), `${a.id} ${o.value}: the same context the mission is filed under`);
  }
  assert.equal(s.ask.find((a) => a.id === "ceo.meeting-brief").picker.options.length, CLIENTS.length);
});

test("the value delivered this month, by the rules, with the work behind each figure", () => {
  const now = at("2026-11-23T09:00:00Z");
  const from = W.monthStartOf(now);
  assert.equal(new Date(from).toISOString(), "2026-10-31T21:00:00.000Z", "Doha midnight on the 1st");
  const svc = (id, segment, protection, mrc) => ({ id, client: "ACC-QIIB", product: "P2P-2", status: "active", mrc, path: [segment], protection });
  const d = {
    now,
    services: [svc("S1", "WB-MS-01", ["MS-RY-01"], 30_000), svc("S2", "WB-MS-01", null, 10_000), svc("S3", "WB-MS-01", ["MS-RY-01"], 20_000)],
    incidents: [{ id: "MI-26-900", title: "A cut on WB-MS-01", segment: "WB-MS-01", cause: "excavation", restoredAt: now - 2 * DAY, durationH: 3.2, servicesDown: 40, clients: 6, clientIds: ["ACC-QIIB"], creditsQar: 2000 }],
    tickets: [
      { id: "TT-1", client: "ACC-QIIB", service: "S2", services: ["S2"], priority: "P2", outage: true, excused: false, status: "resolved", incident: null, restoredAt: now - DAY, openedAt: now - DAY - 4 * HOUR, frtHours: 4, frtTargetHours: 12, breach: false, cause: "splice", causeLabel: "Splice or closure failure" },
      { id: "TT-2", client: "ACC-QIIB", service: "S2", services: ["S2"], priority: "P2", outage: true, excused: false, status: "resolved", incident: null, restoredAt: now - DAY, openedAt: now - 2 * DAY, frtHours: 20, frtTargetHours: 12, breach: true, cause: "splice", causeLabel: "Splice or closure failure" },
      { id: "TT-3", client: "ACC-QIIB", service: "S2", services: ["S2"], priority: "P2", outage: true, excused: false, status: "resolved", incident: null, restoredAt: from - DAY, openedAt: from - 2 * DAY, frtHours: 3, frtTargetHours: 12, breach: false, cause: "splice", causeLabel: "Splice" },
    ],
    orders: [{ id: "SO-1", client: "ACC-QIIB", title: "QIIB · branch link", status: "completed", rfsAt: now - 3 * DAY, committedAt: now + 2 * DAY, rfsBuilding: true, supplyDays: 6 }],
    claims: [{ id: "DC-1", contractor: "Doha Roadworks Co.", segment: "WB-MS-01", closedAt: now - DAY, recoveredQar: 12_000 }],
    invoices: [],
  };
  const v = W.valueThisMonth(d, { assurance: { findings: [] }, live: { cards: [{ id: "WF-X", status: "completed", updatedAt: new Date(now - HOUR).toISOString(), title: "Save plan", outcome: "Save plan in place", context: { playbook: "ceo.save-plan" }, value: { revenueProtectedQar: 500_000, hoursReturned: 6 } }, { id: "WF-R", status: "completed", updatedAt: new Date(now - HOUR).toISOString(), context: { playbook: "ceo.recover-revenue" }, value: { revenueRecoveredQar: 99_999 } }] }, now });
  const f = Object.fromEntries(v.figures.map((x) => [x.key, x]));
  assert.equal(f.creditsAvoidedQar.value, 40 * 400 - 2000 + 500, "the major incident, and 5% of S2's charge for the fault inside its target");
  assert.equal(f.revenueProtectedQar.value, 50_000 + 500_000, "S1 and S3 stayed on their diverse route; the completed save plan");
  assert.equal(f.revenueRecoveredQar.value, 12_000, "the claim; a recovery mission counts through its findings");
  assert.equal(f.daysSaved.value, 5);
  assert.equal(f.hoursReturned.value, Math.round(((180 + 25 * 6) + 45 + 45 + 70 + 120) / 60 + 6));
  assert.ok(f.creditsAvoidedQar.missions[0].sentence.includes("QAR 14,000 of credits avoided"), "the largest first, in business words");
  assert.ok(f.creditsAvoidedQar.missions[0].cast.partners.some((p) => /Ashghal/.test(p.org)), "the partners who worked on it");
  assert.equal(f.revenueProtectedQar.missions[0].missionId, "WF-X", "a mission opens");
  assert.ok(v.rules.length === 6 && v.totals.missions >= 5);
  assert.equal(v.rules.at(-1), "Reference figures: set your organisation's own in Admin › AI value & ROI", "whose figures the rules count with");
});

test("a recovery QNBN Finance approved puts the mission's findings in recovery, once", async () => {
  const calls = [];
  const recover = async (id, opts) => void calls.push([id, opts.by]);
  const w = (fields = {}) => ({ id: "WF-ABC123", data: { context: { playbook: "ceo.recover-revenue" }, scenario: { steps: [{ id: "s1", type: "task", detail: "RA-TF-V39TOH (QatarEnergy) and RA-RN-M63FHT (Baladiya)" }] }, log: [] }, ...fields });
  assert.deepEqual(await W.onCeoMission(w(), { recover }), [], "not before Finance approves");
  const approved = w({ data: { ...w().data, log: [{ type: "human", stepId: W.FINANCE_STEP, result: "done", assignee: "Jassim Al-Mansoori" }] } });
  assert.deepEqual(await W.onCeoMission(approved, { recover }), ["RA-TF-V39TOH", "RA-RN-M63FHT"]);
  assert.ok(calls.every(([, by]) => by.includes("Jassim Al-Mansoori") && by.includes("WF-ABC123")));
  assert.deepEqual(await W.onCeoMission(approved, { recover }), [], "once");
  assert.deepEqual(await W.onCeoMission({ ...approved, id: "WF-OTHER", data: { ...approved.data, context: { playbook: "ceo.save-plan" } } }, { recover }), [], "only recoveries");
});

test("the CEO's page speaks business: no product or system names in what it reads, and the AI views answer the same facts", async () => {
  const s = await E.executiveSummary({ twin: quietTwin, liveValue: null, workforce: null });
  const page = { ...s, brief: [E.ruleBrief(s, "en"), E.ruleBrief(s, "ar")] };
  const hit = JSON.stringify(page).match(PRODUCT_NAMES);
  assert.equal(hit, null, `found “${hit?.[0]}”`);
  assert.equal(s.programmes.find((p) => p.id === "macc").name, "Digital and AI transformation with Microsoft");
  const cites = [];
  const ctx = { cite: (ref) => (cites.push(ref), `[${cites.length}]`) };
  const out = await views.ceo_workforce.run({}, ctx);
  assert.equal(out.output.thisMonth.figures.length, 5);
  assert.deepEqual(out.output.thisMonth.totals, s.value.totals, "the same figures as the page");
  assert.equal(out.output.decisions.length, s.decisions.length);
  assert.ok(out.output.decisions.every((d) => d.preparedBy));
  const credits = await views.ceo_workforce.run({ search: "credits" }, ctx);
  assert.equal(credits.output.thisMonth.figures.length, 1);
  assert.equal(credits.args, "Credits avoided");
  const exec = await views.executive.run({}, ctx);
  assert.ok(exec.output.aiWorkforceThisMonth.figures.length === 5 && exec.output.decisionsToday.every((d) => d.preparedBy));
  assert.ok(exec.output.customersAtRiskAndSavePlans.length >= 1 && exec.output.growthTheAgentsAreWorking.length >= 1);
});
