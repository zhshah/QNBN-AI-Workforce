// More of the wording in Admin › Messages: the war room's notices to the clients and to the CRA, the reason-for-outage
// email, the Teams alert card and the agents' error cards, the NOC missions' emails, what the agents email when they act on
// their own, the concierge's email replies and the inbox's own emails (reply subjects, alarm acknowledgements, invoice
// replies, complaint alerts); and the war room's service credits, which follow the SLA saved in Admin › Processes. Until a
// Global Administrator saves other words, each message says exactly what the code always wrote (frozen here from the code
// before the templates); a saved template reaches the next message; a template may use only its message's placeholders.
// Nothing is sent and the scratch files are deleted at the end.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
delete process.env.D365_READ_URL;
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "message-templates-more-"));
Object.assign(process.env, { SETTINGS_FILE: path.join(DIR, "settings.json"), HUMAN_LOOP_FILE: path.join(DIR, "human-loop.json"), NOC_DATA_DIR: DIR, QNBN_FILE: path.join(DIR, "qnbn.json"), INDUSTRY_FILE: path.join(DIR, "industry.json") });
process.on("exit", () => fs.rmSync(DIR, { recursive: true, force: true }));

const { config } = await import("../server/config.js");
config.publicHost = "console.example.test";
config.hotel.brand = "Contoso Fibre";
const { settings } = await import("../server/settings.js");
const { renderEmail } = await import("../server/mailer.js");
const W = await import("../server/noc/war-room.js");
const { teams, errorReply } = await import("../server/teams.js");
Object.defineProperty(teams, "enabled", { get: () => true, configurable: true });
teams.teamsPeople = () => [];
const CTX = { product: "QNBN AI Workforce", organisation: "QNBN", brand: "QNBN", logo: null, photo: () => null, url: (p) => p };
teams.cardContext = () => CTX;
const { escalationCard } = await import("../server/teams-cards.js");
const HL = await import("../server/human-loop.js");
const P = await import("../server/noc/noc-playbooks.js");
const A = await import("../server/autonomy.js");
const { conciergeReply, conciergeMessages } = await import("../server/whatsapp-agent.js");
const I = await import("../server/inbox.js");
await settings.load();

const GROUPS = ["messages.incident", "messages.regulator", "messages.rfo", "messages.teams", "messages.noc.triage", "messages.noc.works", "messages.autonomy", "messages.concierge", "messages.inbox", "messages.invoices", "messages.complaints"];

// What a mailer email says, a line each: its subject and headings, then its blocks in order (a table as its rows).
const said = (email) => [
  email.subject ?? null,
  email.heading,
  email.subheading,
  ...email.blocks.map((b) =>
    b.type === "facts" ? `facts: ${b.rows.map(([label, value]) => `${label} = ${value}`).join(" | ")}` : b.type === "list" ? `list ${b.title}: ${b.items.join(" | ")}` : b.type === "callout" ? `callout ${b.tone} ${b.title}: ${b.text}` : b.text,
  ),
];
// What a Teams card says: its texts, titles and placeholders, in order.
const WORDS = new Set(["text", "title", "placeholder", "label", "summary", "altText", "fallbackText"]);
const cardSays = (node) => (Array.isArray(node) ? node.flatMap(cardSays) : node && typeof node === "object" ? Object.entries(node).flatMap(([key, value]) => (typeof value === "string" ? (WORDS.has(key) ? [value] : []) : cardSays(value))) : []);
const missionEmails = (scenario) => scenario.steps.filter((s) => s.type === "email").map((s) => [s.id, s.subject, s.message]);

// ---------- the war room ----------
const SEG = { id: "LUS-WB-02", fibres: 288, tier: "trunk", fromName: "Lusail CO", toName: "West Bay CO" };
const ACTIVE = {
  id: "WR-LUSWB02-1",
  mi: "MI-26-0042",
  kind: "cut",
  label: "Fibre cut",
  severity: "P1",
  title: "Fibre cut on LUS-WB-02 at 7.05 km",
  target: "LUS-WB-02",
  segment: SEG,
  km: 7.05,
  road: "Lusail Expressway",
  site: null,
  closure: null,
  facts: { permit: { id: "DP-26-4644", holder: "Lusail Infra Contractors" }, unauthorised: false, manhole: { manhole: "MH-LUS-118" } },
  openedAt: "2026-11-23T12:24:00.000Z",
  status: "active",
  restoredAt: null,
  elapsedMin: 95,
  eta: "2026-11-23T16:10:00.000Z",
  stage: { key: "splicing", label: "Splicing" },
  splicing: { startedAt: "2026-11-23T13:40:00.000Z", doneAt: null, done: 96, total: 288 },
  comms: { everyMin: 30 },
  impact: {
    circuits: [
      { id: "VFQ-LUS-06", client: "Vodafone Qatar", type: "Mobile backhaul", state: "down", wasDown: true, backAt: null },
      { id: "VFQ-LUS-07", client: "Vodafone Qatar", type: "Mobile backhaul", state: "rerouted", wasDown: false, backAt: null },
      { id: "OOR-5G-LUS", client: "Ooredoo", type: "5G backhaul", state: "rerouted", wasDown: false, backAt: null },
    ],
    totals: { down: 1, rerouted: 2, circuits: 3, clients: 2 },
    groups: [{ key: "life-safety", circuits: [{}, {}], down: 1, rerouted: 1 }],
  },
  peak: { cellsOffAir: 4, homes: 1200 },
};
const RESTORED = {
  ...ACTIVE,
  status: "restored",
  restoredAt: "2026-11-23T16:31:00.000Z",
  elapsedMin: 247,
  eta: null,
  stage: null,
  splicing: { startedAt: "2026-11-23T13:40:00.000Z", doneAt: "2026-11-23T16:00:00.000Z", done: 288, total: 288 },
  facts: { permit: null, unauthorised: true, manhole: null },
  impact: {
    ...ACTIVE.impact,
    circuits: [
      { id: "VFQ-LUS-06", client: "Vodafone Qatar", type: "Mobile backhaul", state: "reverted", wasDown: true, backAt: "2026-11-23T15:02:00.000Z" },
      { id: "VFQ-LUS-07", client: "Vodafone Qatar", type: "Mobile backhaul", state: "reverted", wasDown: false, backAt: null },
    ],
    groups: [],
  },
};
const POWER = { ...RESTORED, kind: "power", label: "Central office on batteries", site: { name: "Lusail CO" }, segment: null, target: "CO-LS", title: "Lusail CO on batteries" };
const VODAFONE = { client: "Vodafone Qatar", ticket: "TT-26-1042" };
const OOREDOO = { client: "Ooredoo", ticket: null };
const KHALID = { name: "Eng. Khalid Al-Sada" };
const HESSA = { name: "Dr. Hessa Al-Thani" };
const RFO = {
  ref: "MI-26-0042",
  number: "RFO-26-0042",
  title: "Fibre cut on LUS-WB-02",
  label: "Fibre cut",
  openedAt: "2026-11-23T12:24:00.000Z",
  restoredAt: "2026-11-23T16:31:00.000Z",
  durationMin: 247,
  rootCause: { summary: "Third-party excavation by Lusail Infra Contractors under DP-26-4644" },
  signOff: { approver: "Dr. Mariam Al-Sulaiti", approverTitle: "Duty NOC Manager" },
  actions: { preventive: ["Mark the duct along the expressway", "Brief the contractor's crews", "Add the section to the DAS watch", "Plan a second route", "A fifth action that is not listed"] },
  clients: [
    { client: "Vodafone Qatar", outageMin: 158, downCircuits: 1, creditQar: 4300 },
    { client: "Ooredoo", outageMin: 0, downCircuits: 0, creditQar: 0 },
  ],
};
const RFO_LINK = "https://console.example.test/api/noc/warroom/WR-LUSWB02-1/rfo?client=ACC-VODAFONE";
const DOWN_ROOM = { openedAt: "2026-11-23T12:24:00.000Z", downIds: ["ASH-ITS-2", "QE-RL-01", "VFQ-LUS-06"] };
const DOWN_AT = Date.parse("2026-11-23T20:00:00.000Z");
const credits = () => {
  const { rule, cap, now, atEta, mrcDownQar } = W.roomCredits(DOWN_ROOM, DOWN_AT);
  return { rule, cap, now, atEta, mrcDownQar };
};
const warRoom = () => ({
  incident: {
    first: said(W.updateEmail(ACTIVE, VODAFONE, { n: 1, final: false, to: KHALID, nextAt: "2026-11-23T13:10:00.000Z" })),
    update: said(W.updateEmail(ACTIVE, OOREDOO, { n: 3, final: false, to: { name: "" }, nextAt: null })),
    final: said(W.updateEmail(RESTORED, VODAFONE, { n: 9, final: true, to: KHALID, nextAt: null })),
    finalPower: said(W.updateEmail(POWER, OOREDOO, { n: 4, final: true, to: KHALID, nextAt: null })),
  },
  regulator: {
    first: said(W.craEmail(ACTIVE, { n: 1, reference: "CRA-26-0042", to: HESSA })),
    update: said(W.craEmail(RESTORED, { n: 2, reference: "CRA-26-0042", to: HESSA })),
    a2aActive: W.craPartnerText(ACTIVE),
    a2aRestored: W.craPartnerText(RESTORED),
  },
  rfo: {
    mine: said(W.rfoEmail(RFO, VODAFONE, { to: KHALID, link: RFO_LINK })),
    none: said(W.rfoEmail(RFO, OOREDOO, { to: KHALID, link: null })),
    other: said(W.rfoEmail(RFO, { client: "Nobody" }, { to: { name: null }, link: null })),
  },
  sla: credits(),
});

// ---------- Teams ----------
const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
const kase = (extra = {}) => ({ id: "HL-1A2B3C", kind: "email", source: { type: "inbound", id: "IN-1" }, title: "Email from Ali Al-Hajri: Fault on the MoI circuit", detail: "A disconnection on a government circuit", why: "The sender reports a disconnection: a person should act", agent: "concierge", clock: "14:05", createdAt: ago(7), status: "waiting", level: 0, repeats: 0, attempts: [], teams: [], canHandOver: true, timeline: [], ...extra });
const ME = { kind: "user", id: "u-1", name: "Fatima Operator", upn: "fatima@example.invalid", permissions: ["view.operations"] };
const card = (extra, options) => cardSays(escalationCard(CTX, HL.humanLoop.cardModel(kase(extra)), options));
const cards = async () => ({
  email: card({}, { canAct: true, notice: "Reminder: still waiting for a person after 7 minutes" }),
  approval: card({ kind: "approval", canHandOver: false }, { canAct: true }),
  mission: card({ kind: "mission", canHandOver: false, agent: "nobody" }, { canAct: true }),
  taken: card({ status: "taken", takenBy: { name: "Mariam" }, takenClock: "14:20", takenVia: "teams", takenAt: ago(5) }, { canAct: true, userIds: ["t-1"] }),
  readOnly: card({}, { canAct: false }),
  gone: cardSays(await HL.humanLoop.teamsAction("take", { case: "HL-000000" }, ME, null)),
  answerError: cardSays(errorReply(CTX, ME)),
  actionError: cardSays(errorReply(CTX, ME, { action: true })),
});

// ---------- the NOC missions ----------
const GROUP = { title: "Fibre cut on LUS-WB-02", compression: "42 alarms → 1 root cause", noiseRemovedPct: 97, reasoning: "LOS on every fibre of the cable at once.", confidence: 0.96, sources: "RFTS, OTDR", count: 42, firstAt: "2026-11-23T12:24:00.000Z", target: "LUS-WB-02", type: "cable" };
const CUT = {
  group: GROUP,
  kind: "cut",
  cable: { id: "LUS-WB-02", name: "Lusail–West Bay trunk", fibres: 288 },
  closure: null,
  site: null,
  cell: null,
  km: 7.05,
  near: { id: "SC-LUS-07", manhole: "MH-LUS-118", km: 7.1 },
  circuits: [
    { id: "UGN-MOI-P01", state: "down", criticality: "critical", contact: "c_test_gn" },
    { id: "VFQ-LUS-06", state: "down", criticality: "high", contact: "c_test_vf" },
    { id: "OOR-5G-LUS", state: "rerouted", criticality: "high", contact: "c_test_oo" },
  ],
  mi: { id: "MI-26-0042", tickets: ["TT-1", "TT-2"] },
  service: null,
  permit: { id: "DP-26-4644", holder: "Lusail Infra Contractors", km: 7 },
  clients: [
    { contact: "c_test_gn", name: "UGN", circuits: ["UGN-MOI-P01"], down: ["UGN-MOI-P01"], rerouted: [], critical: true },
    { contact: "c_test_vf", name: "Vodafone", circuits: ["VFQ-LUS-06", "VFQ-LUS-07"], down: ["VFQ-LUS-06"], rerouted: ["VFQ-LUS-07"], critical: false },
    { contact: "c_test_oo", name: "Ooredoo", circuits: ["OOR-5G-LUS"], down: [], rerouted: ["OOR-5G-LUS"], critical: false },
  ],
  operators: [],
};
const POWER_CUT = { ...CUT, group: { ...GROUP, title: "Lusail CO on batteries", type: "DC power plant" }, kind: "power", cable: null, km: null, near: null, site: { name: "Lusail CO" }, circuits: [], mi: null, permit: null, clients: [], operators: ["c_test_op1", "c_test_op2"] };
const DEGRADE = {
  ...CUT,
  group: { ...GROUP, title: "Loss rising on WB-MS-01" },
  kind: "degrade",
  cable: { id: "WB-MS-01", name: "West Bay–Msheireb core", fibres: 144 },
  km: 2.6,
  near: null,
  mi: null,
  permit: null,
  clients: [
    { contact: "c_test_a", name: "Client A", circuits: ["A-1", "A-2", "A-3", "A-4", "A-5"], down: [], rerouted: [], critical: true },
    { contact: "c_test_b", name: "Client B", circuits: ["B-1"], down: [], rerouted: [], critical: true },
  ],
};
const PREVENT = {
  at: "2026-11-23T08:00:00.000Z",
  kind: "degrade",
  cable: { id: "WB-MS-01", name: "West Bay–Msheireb core", fromName: "West Bay CO", toName: "Msheireb CO", tier: "trunk", fibres: 144, ring: "Doha core ring", result: "Loss rising", deltaDb: 2.8 },
  km: 2.6,
  lossDb: 2.8,
  cause: "a stressed splice",
  near: { id: "SC-WB-12", manhole: "MH-WB-33", distanceM: 40 },
  nearClosure: true,
  permits: [{ id: "DP-26-1001", holder: "Ashghal roads", distanceM: 120 }],
  circuits: [
    { id: "A-1", state: "unprotected" },
    { id: "A-2", state: "protected" },
    { id: "B-1", state: "protected" },
  ],
  unprotected: 1,
  protected: 2,
  monthlyAtRiskQar: 85000,
  clients: [
    { contact: "c_test_a", name: "Client A", circuits: ["A-1", "A-2"], down: ["A-1"], rerouted: [] },
    { contact: "c_test_b", name: "Client B", circuits: ["B-1"], down: [], rerouted: ["B-1"] },
  ],
  window: { window: "Thu 26 Nov 01:00–04:00" },
  quote: { joints: 12, text: "Call-out QAR 4,500 + 12 joints × QAR 650", total: 12300 },
  incident: null,
};
const CONFLICT = {
  conflict: { id: "protection-path:X", rule: "protection-path", label: "Both paths of a critical circuit", severity: "critical", title: "Both paths of UGN-MOI-P01 on one night", reason: "Both paths would be down at once.", advice: "Move CR-1001.", night: "2026-11-25", nightLabel: "Wed 25 → Thu 26 Nov" },
  items: [],
  moved: [{ id: "CR-1001", type: "DWDM firmware", where: "Doha core ring", from: "Thu 26 Nov 01:00–03:00", to: "Sun 6 Dec 01:00–03:00", notice: 10, source: "cab", clients: [], circuits: [] }],
  keep: ["PW-2310"],
  owners: [{ contact: "c_test_owner", name: "Rajesh Menon", item: "CR-1001", team: "Transmission engineering", moving: true }],
  clients: [
    { contact: "c_test_a", name: "Client A", item: "CR-1001", circuits: ["A-1", "A-2"] },
    { contact: "c_test_b", name: "Client B", item: "CR-1001", circuits: [] },
  ],
  clientCount: 2,
  criticalMonthlyQar: 0,
  criticalCircuits: [],
};
const missions = () => ({
  cut: missionEmails(P.triageScenario(CUT)),
  power: missionEmails(P.triageScenario(POWER_CUT)),
  degrade: missionEmails(P.triageScenario(DEGRADE)),
  prevent: missionEmails(P.preventScenario(PREVENT)),
  conflict: missionEmails(P.conflictScenario(CONFLICT)),
});

// ---------- the hotel's agents: autonomous actions, the concierge, the inbox ----------
const ARRIVAL = { name: "Mr. Omar Haddad", eta: "14:30", roomNumber: "1204", roomType: "Deluxe Sea View King", nights: 3, guestId: "G-1" };
const GUEST = { id: "G-1", fullName: "Ms. Aisha Al-Kuwari", loyalty: { tier: "Platinum" }, booking: { roomNumber: "0907" }, preferences: ["Feather-free pillows", "Late breakfast", "Arabic newspapers", "Quiet room", "Sparkling water", "A sixth preference"] };
const UNHAPPY = { aiNotes: { headline: "Noise from the room next door", summary: "The guest could not sleep and is upset.", nextActions: ["Offer a quieter room", "Comp the breakfast"] }, purpose: "Complaint" };
const autonomy = () => ({
  vip: said(A.vipEmail(ARRIVAL, GUEST)),
  vipLater: said(A.vipEmail({ ...ARRIVAL, eta: null, roomNumber: null, nights: 1 }, { preferences: [] })),
  recovery: said(A.recoveryEmail(GUEST, UNHAPPY)),
  recoveryOut: said(A.recoveryEmail({ ...GUEST, booking: { roomNumber: null } }, { aiNotes: { headline: null, summary: null }, purpose: "A call" })),
});
const STAYING = { id: "G-TEST", title: "Mr.", firstName: "Omar", lastName: "Haddad", fullName: "Mr. Omar Haddad", phone: "+97455500002", email: "omar@example.com", booking: { confirmation: "AT-12345", roomType: "Deluxe Sea View King" } };
const stranger = (to, name) => ({ key: null, name, role: "Guest", organisation: null, realEmail: to, email: to });
const concierge = () => [
  said(conciergeReply({ contact: { name: "Mr. Omar Haddad" }, to: "omar@example.com", text: "Thank you for your email.\n\nYour transfer is booked for 14:00.\n\n\nSee you soon.", guest: STAYING, replyTo: { subject: "RE: Airport transfer" } })),
  said(conciergeReply({ contact: stranger("sara@example.com", "Sara Two"), to: "sara@example.com", text: "Hello there", replyTo: { subject: "Fw: Question about a stay" } })),
  said(conciergeReply({ contact: stranger("x@example.com", "x@example.com"), to: "x@example.com", text: "Hi", replyTo: null })),
  said(conciergeReply({ contact: stranger("y@example.com", "Yusuf"), to: "y@example.com", text: "Hi", replyTo: { fromName: "Yusuf", subject: "" } })),
];
const INVOICE_ROWS = [
  ["Invoice", "INV-7781"],
  ["Purchase order", "PO-26-0188"],
  ["Amount", "QAR 12,300.00"],
  ["Payment due", "Sun 20 Dec"],
  ["Payment terms", "Net 30"],
];
const MISMATCH = ["Amount within tolerance: Invoice QAR 13,900.00 · order QAR 12,300.00"];
const COMPLAINANT = { fullName: "Ms. Aisha Al-Kuwari", loyalty: { tier: "Gold" }, booking: { roomNumber: "0907", confirmation: "AT-99881" } };
const invoice = (number, extra) => ({ vendor: "Gulf FiberWorks", number, po: "PO-26-0188", ...extra });
const inbox = () => ({
  subjects: ["Invoice INV-7781", "RE: Fw: Invoice INV-7781 · Ref WF-1A2B3C", "  aw: [2]: Bestellung  ", ""].map(I.replySubject),
  alarm: said(I.alarmAck({ id: "ALM-26-0007", scenarioName: "Fibre cut runbook", reply: "Fibre cut runbook started: the crew is on its way." })),
  alarmNoRunbook: said(I.alarmAck({ id: "ALM-26-0008", scenarioName: null, reply: "A person will look at it." })),
  approved: said(I.invoiceApproved(invoice("INV-7781", { rows: INVOICE_ROWS }))),
  approvedNoNumber: said(I.invoiceApproved(invoice(null, { rows: INVOICE_ROWS }))),
  query: said(I.invoiceQuery(invoice("INV-7781", { found: MISMATCH }))),
  queryNoNumber: said(I.invoiceQuery(invoice(null, { found: MISMATCH }))),
  complaintAnswered: said(I.complaintAlert({ guest: COMPLAINANT, name: "Ms. Aisha Al-Kuwari", mission: null, mood: "negative", wrote: "The room was not ready.", answered: true })),
  complaintUnknown: said(I.complaintAlert({ guest: null, name: null, mission: null, mood: "negative", wrote: "The room was not ready.", answered: false })),
});

// Frozen from the code before the templates (the same inputs, the code's own words).
const EXPECTED = {
  incident: {
    first: [
      "[MI-26-0042] Major incident notice: Fibre cut on LUS-WB-02 at 7.05 km",
      "Major incident notice",
      "Fibre cut on LUS-WB-02 at 7.05 km",
      "Khalid, QNBN has declared major incident MI-26-0042, which affects your services (your trouble ticket TT-26-1042). Every affected client receives the same facts at the same time.",
      "facts: What happened = Third-party excavation cut QNBN's 288-fibre trunk cable LUS-WB-02 (Lusail CO → West Bay CO) 7.05 km from Lusail CO, near manhole MH-LUS-118 on Lusail Expressway, at 15:24. | Now = Splicing: 96 of 288 fibres done, life-safety and critical circuits first. | Restoration = Expected by 19:10 (Doha time) | Next update = 16:10 (every 30 minutes), or sooner if anything changes | Trouble ticket = TT-26-1042 | Major incident = MI-26-0042",
      "list Your services: VFQ-LUS-06 (Mobile backhaul): down | VFQ-LUS-07 (Mobile backhaul): on its diverse route (no outage)",
      "callout bad Some of your services are down: The splicing crew restores life-safety and critical government circuits first, then mobile backhaul, then enterprise circuits.",
      "Rania, Major Incident Communications Agent, for QNBN's Network Operations Centre (duty NOC manager Dr. Mariam Al-Sulaiti). Service desk 800 7626 (24/7) · TT web portal.",
    ],
    update: [
      "[MI-26-0042] Major incident update 3: Fibre cut on LUS-WB-02 at 7.05 km",
      "Major incident update 3",
      "Fibre cut on LUS-WB-02 at 7.05 km",
      "Hello, this is QNBN's update 3 on major incident MI-26-0042. Every affected client receives the same facts at the same time.",
      "facts: What happened = Third-party excavation cut QNBN's 288-fibre trunk cable LUS-WB-02 (Lusail CO → West Bay CO) 7.05 km from Lusail CO, near manhole MH-LUS-118 on Lusail Expressway, at 15:24. | Now = Splicing: 96 of 288 fibres done, life-safety and critical circuits first. | Restoration = Expected by 19:10 (Doha time) | Next update = null | Trouble ticket = null | Major incident = MI-26-0042",
      "list Your services: OOR-5G-LUS (5G backhaul): on its diverse route (no outage)",
      "callout info Your services are on their diverse route: No outage on your side; resilience is reduced until the repair is complete.",
      "Rania, Major Incident Communications Agent, for QNBN's Network Operations Centre (duty NOC manager Dr. Mariam Al-Sulaiti). Service desk 800 7626 (24/7) · TT web portal.",
    ],
    final: [
      "[MI-26-0042] Service restored: Fibre cut on LUS-WB-02 at 7.05 km",
      "Service restored",
      "Fibre cut on LUS-WB-02 at 7.05 km",
      "Khalid, QNBN has restored the services affected by major incident MI-26-0042 (your trouble ticket TT-26-1042). Every affected client receives the same facts at the same time.",
      "facts: What happened = Excavation without a permit cut QNBN's 288-fibre trunk cable LUS-WB-02 (Lusail CO → West Bay CO) 7.05 km from Lusail CO on Lusail Expressway, at 15:24. | Now = Cable repaired and tested at 19:31, 4 h 7 min after detection; every circuit is back on its primary path. | Restoration = Your services back at 18:02; the cable fully repaired and tested at 19:31, 4 h 7 min after detection | Next update = The reason-for-outage report follows within 5 working days | Trouble ticket = TT-26-1042 | Major incident = MI-26-0042",
      "list Your services: VFQ-LUS-06 (Mobile backhaul): back on its primary route since 18:02 | VFQ-LUS-07 (Mobile backhaul): back on its primary route",
      "callout ok Your services are back: Please tell the service desk if anything is not back to normal.",
      "Rania, Major Incident Communications Agent, for QNBN's Network Operations Centre (duty NOC manager Dr. Mariam Al-Sulaiti). Service desk 800 7626 (24/7) · TT web portal.",
    ],
    finalPower: [
      "[MI-26-0042] Service restored: Lusail CO on batteries",
      "Service restored",
      "Lusail CO on batteries",
      "Khalid, QNBN has restored the services affected by major incident MI-26-0042. Every affected client receives the same facts at the same time.",
      "facts: What happened = Lusail CO lost its mains at 15:24 and its standby generator did not start: the site ran on batteries. | Now = Restored at 19:31, 4 h 7 min after detection. | Restoration = 19:31, 4 h 7 min after detection | Next update = The reason-for-outage report follows within 5 working days | Trouble ticket = null | Major incident = MI-26-0042",
      "list Your services: ",
      "callout ok Your services are back: Please tell the service desk if anything is not back to normal.",
      "Rania, Major Incident Communications Agent, for QNBN's Network Operations Centre (duty NOC manager Dr. Mariam Al-Sulaiti). Service desk 800 7626 (24/7) · TT web portal.",
    ],
  },
  regulator: {
    first: [
      "Major incident notification: QNBN MI-26-0042 · Fibre cut on LUS-WB-02 at 7.05 km",
      "Major incident notification",
      "MI-26-0042 · Fibre cut · P1",
      "Hessa, QNBN notifies the CRA of a major incident on its passive fibre network, as its licence requires.",
      "facts: Incident = MI-26-0042 · Fibre cut (P1) | Detected = Mon, 23 Nov 2026, 15:24 | Where = LUS-WB-02 (Lusail CO → West Bay CO) at 7.05 km, near MH-LUS-118, Lusail Expressway | Cause = Third-party excavation under dig permit DP-26-4644 (Lusail Infra Contractors) | Services = 1 down, 2 on their diverse route (3 on the cable) | Government (UGN) circuits = 2: 1 down, 1 on their diverse route | Clients affected = 2 | 5G sites off air = 4 | Homes affected = 1200 | Status = Splicing: 96 of 288 fibres done, life-safety and critical circuits first. | Restoration = Expected by 19:10 | CRA reference = CRA-26-0042 | Next update = Every 4 hours until restored | Reason-for-outage report = Within 5 working days (by Monday, 30 November 2026)",
      "Amira, SLA & Regulatory Agent, on behalf of Hessa Al-Kubaisi, Regulatory Affairs Manager, QNBN.",
    ],
    update: [
      "Major incident update 2: QNBN MI-26-0042 · Fibre cut on LUS-WB-02 at 7.05 km",
      "Major incident update 2",
      "MI-26-0042 · Fibre cut · P1",
      "Hessa, this is QNBN's update 2 on major incident MI-26-0042.",
      "facts: Incident = MI-26-0042 · Fibre cut (P1) | Detected = Mon, 23 Nov 2026, 15:24 | Where = LUS-WB-02 (Lusail CO → West Bay CO) at 7.05 km, Lusail Expressway | Cause = Excavation without a permit (being confirmed with Ashghal) | Services = 1 down, 2 on their diverse route (3 on the cable) | Government (UGN) circuits = None affected | Clients affected = 2 | 5G sites off air = 4 | Homes affected = 1200 | Status = Cable repaired and tested at 19:31, 4 h 7 min after detection; every circuit is back on its primary path. | Restoration = Restored Mon, 23 Nov 2026, 19:31 | CRA reference = CRA-26-0042 | Next update = None: restored | Reason-for-outage report = Within 5 working days (by Monday, 30 November 2026)",
      "Amira, SLA & Regulatory Agent, on behalf of Hessa Al-Kubaisi, Regulatory Affairs Manager, QNBN.",
    ],
    a2aActive: "Major incident notification from QNBN, MI-26-0042: Third-party excavation cut QNBN's 288-fibre trunk cable LUS-WB-02 (Lusail CO → West Bay CO) 7.05 km from Lusail CO, near manhole MH-LUS-118 on Lusail Expressway, at 15:24. Splicing: 96 of 288 fibres done, life-safety and critical circuits first. 1 services down, 2 on their diverse route.",
    a2aRestored: "Major incident notification from QNBN, MI-26-0042: Excavation without a permit cut QNBN's 288-fibre trunk cable LUS-WB-02 (Lusail CO → West Bay CO) 7.05 km from Lusail CO on Lusail Expressway, at 15:24. Cable repaired and tested at 19:31, 4 h 7 min after detection; every circuit is back on its primary path. 1 services down, 2 on their diverse route.",
  },
  rfo: {
    mine: [
      "[MI-26-0042] Reason for outage RFO-26-0042: Fibre cut on LUS-WB-02",
      "Reason-for-outage report",
      "RFO-26-0042 · MI-26-0042",
      "Khalid, here is QNBN's reason-for-outage report on major incident MI-26-0042, signed off by Dr. Mariam Al-Sulaiti, Duty NOC Manager.",
      "facts: Incident = MI-26-0042 · Fibre cut | Detected = Mon, 23 Nov 2026, 15:24 | Restored = Mon, 23 Nov 2026, 19:31 | Duration = 4 h 7 min | Root cause = Third-party excavation by Lusail Infra Contractors under DP-26-4644 | Your outage = 2 h 38 min on 1 circuit | Service credits = QAR 4,300, on your next invoice (SLA annex)",
      "list What QNBN is doing so it does not happen again: Mark the duct along the expressway | Brief the contractor's crews | Add the section to the DAS watch | Plan a second route",
      "The full report, with the timeline, the OTDR trace and your circuits: https://console.example.test/api/noc/warroom/WR-LUSWB02-1/rfo?client=ACC-VODAFONE",
      "Rania, Major Incident Communications Agent, for QNBN's Network Operations Centre.",
    ],
    none: [
      "[MI-26-0042] Reason for outage RFO-26-0042: Fibre cut on LUS-WB-02",
      "Reason-for-outage report",
      "RFO-26-0042 · MI-26-0042",
      "Khalid, here is QNBN's reason-for-outage report on major incident MI-26-0042, signed off by Dr. Mariam Al-Sulaiti, Duty NOC Manager.",
      "facts: Incident = MI-26-0042 · Fibre cut | Detected = Mon, 23 Nov 2026, 15:24 | Restored = Mon, 23 Nov 2026, 19:31 | Duration = 4 h 7 min | Root cause = Third-party excavation by Lusail Infra Contractors under DP-26-4644 | Your outage = None: your services stayed on their diverse route | Service credits = None due under the SLA annex",
      "list What QNBN is doing so it does not happen again: Mark the duct along the expressway | Brief the contractor's crews | Add the section to the DAS watch | Plan a second route",
      "Rania, Major Incident Communications Agent, for QNBN's Network Operations Centre.",
    ],
    other: [
      "[MI-26-0042] Reason for outage RFO-26-0042: Fibre cut on LUS-WB-02",
      "Reason-for-outage report",
      "RFO-26-0042 · MI-26-0042",
      "Hello, here is QNBN's reason-for-outage report on major incident MI-26-0042, signed off by Dr. Mariam Al-Sulaiti, Duty NOC Manager.",
      "facts: Incident = MI-26-0042 · Fibre cut | Detected = Mon, 23 Nov 2026, 15:24 | Restored = Mon, 23 Nov 2026, 19:31 | Duration = 4 h 7 min | Root cause = Third-party excavation by Lusail Infra Contractors under DP-26-4644 | Your outage = null | Service credits = None due under the SLA annex",
      "list What QNBN is doing so it does not happen again: Mark the duct along the expressway | Brief the contractor's crews | Add the section to the DAS watch | Plan a second route",
      "Rania, Major Incident Communications Agent, for QNBN's Network Operations Centre.",
    ],
  },
  sla: {
    rule: "SLA annex: 5%, 10%, 15% or 20% of a connection's monthly charge when its repair is up to 2, 4, 8 or more hours late. Repair targets: 24 working hours (standard licence SLA), 12 hours (Enhanced sub-frame) or 6 hours (Critical: UGN, health and security), in calendar hours for the sub-frame agreements.",
    cap: 29400,
    now: 5300,
    atEta: 5300,
    mrcDownQar: 147000,
  },
  cards: {
    email: [
      "QNBN AI WORKFORCE · NEEDS A PERSON · EMAIL",
      "Email from Ali Al-Hajri: Fault on the MoI circuit",
      "Waiting since 14:05 (7 min) · HL-1A2B3C",
      "Waiting for a person",
      "Reminder: still waiting for a person after 7 minutes",
      "**Layla** · Guest Concierge Agent · Guest Services",
      "The sender reports a disconnection: a person should act",
      "A disconnection on a government circuit",
      "Next",
      "What should Layla do? (optional)",
      "HL-1A2B3C · QNBN AI Workforce · Human in the loop: whoever takes it stops the escalation; every step is audited",
      "I'll take it",
      "Let Layla handle it",
      "Resolved",
      "Open in the app",
    ],
    approval: [
      "QNBN AI WORKFORCE · NEEDS A PERSON · APPROVAL",
      "Email from Ali Al-Hajri: Fault on the MoI circuit",
      "Waiting since 14:05 (7 min) · HL-1A2B3C",
      "Waiting for a person",
      "**Layla** · Guest Concierge Agent · Guest Services",
      "The sender reports a disconnection: a person should act",
      "A disconnection on a government circuit",
      "Next",
      "A note for the team (optional)",
      "HL-1A2B3C · QNBN AI Workforce · Human in the loop: whoever takes it stops the escalation; every step is audited",
      "I'll take it",
      "Open in the app",
    ],
    mission: [
      "QNBN AI WORKFORCE · NEEDS A PERSON · MISSION",
      "Email from Ali Al-Hajri: Fault on the MoI circuit",
      "Waiting since 14:05 (7 min) · HL-1A2B3C",
      "Waiting for a person",
      "The sender reports a disconnection: a person should act",
      "Next",
      "A note for the team (optional)",
      "HL-1A2B3C · QNBN AI Workforce · Human in the loop: whoever takes it stops the escalation; every step is audited",
      "I'll take it",
      "Resolved",
      "Open in the app",
    ],
    taken: [
      "QNBN AI WORKFORCE · NEEDS A PERSON · EMAIL",
      "Email from Ali Al-Hajri: Fault on the MoI circuit",
      "Waiting since 14:05 (7 min) · HL-1A2B3C",
      "Taken by Mariam",
      "**Layla** · Guest Concierge Agent · Guest Services",
      "The sender reports a disconnection: a person should act",
      "A disconnection on a government circuit",
      "Taken by",
      "What should Layla do? (optional)",
      "HL-1A2B3C · QNBN AI Workforce · Human in the loop: whoever takes it stops the escalation; every step is audited",
      "Refresh",
      "Let Layla handle it",
      "Resolved",
      "Open in the app",
    ],
    readOnly: [
      "QNBN AI WORKFORCE · NEEDS A PERSON · EMAIL",
      "Email from Ali Al-Hajri: Fault on the MoI circuit",
      "Waiting since 14:05 (7 min) · HL-1A2B3C",
      "Waiting for a person",
      "**Layla** · Guest Concierge Agent · Guest Services",
      "The sender reports a disconnection: a person should act",
      "A disconnection on a government circuit",
      "Next",
      "HL-1A2B3C · QNBN AI Workforce · Human in the loop: whoever takes it stops the escalation; every step is audited",
      "Open in the app",
    ],
    gone: [
      "QNBN AI WORKFORCE · NEEDS A PERSON",
      "This item is no longer in the app",
      "Closed",
      "HL-000000 · QNBN AI Workforce · Human in the loop: whoever takes it stops the escalation; every step is audited",
    ],
    answerError: [
      "QNBN AI WORKFORCE · SORRY",
      "I couldn't answer that right now",
      "Something went wrong on my side: please try again in a moment.",
      "QNBN AI Workforce · QNBN",
      "I couldn't answer that right now",
    ],
    actionError: [
      "QNBN AI WORKFORCE · SORRY",
      "That didn't work",
      "Something went wrong on my side: please try again in a moment.",
      "QNBN AI Workforce · QNBN",
      "That didn't work",
    ],
  },
  missions: {
    cut: [
      [
        "s5",
        "Fibre cut on LUS-WB-02: your circuits and our ETA",
        "Dear {recipient}, QNBN's remote fibre test system detected a cut on cable LUS-WB-02 (Lusail–West Bay trunk) at 7.05 km. Your circuits: UGN-MOI-P01 is down. Our splicing crew: {Crew ETA} Excavation permit: {Emergency permit} We restore the critical circuits first and will update you every 30 minutes until your service is back. {agent}, QNBN Major Incident Communications",
      ],
      [
        "s6",
        "Fibre cut on LUS-WB-02: your circuits and our ETA",
        "Dear {recipient}, QNBN's remote fibre test system detected a cut on cable LUS-WB-02 (Lusail–West Bay trunk) at 7.05 km. Your circuits: VFQ-LUS-06 is down; VFQ-LUS-07 runs on its diverse route. Our splicing crew: {Crew ETA} Excavation permit: {Emergency permit} We restore the critical circuits first and will update you every 30 minutes until your service is back. {agent}, QNBN Major Incident Communications",
      ],
      [
        "s7",
        "Triaged: Fibre cut on LUS-WB-02",
        "Dear {recipient}, 42 alarms → 1 root cause (97% noise removed): LOS on every fibre of the cable at once. Tickets: 2 under MI-26-0042. Crew: {Crew ETA} Permit: {Emergency permit} Clients told: UGN and Vodafone. {agent}, NOC Incident Agent",
      ],
    ],
    power: [
      [
        "s2",
        "Urgent: portable generator to Lusail CO",
        "Dear {recipient}, Lusail CO is on batteries: the mains failed and generator G1 did not start. Please send an engineer with a portable generator now, and tell us the ETA. {agent}, QNBN Field Dispatch",
      ],
      [
        "s4",
        "Lusail CO: your colocated equipment on battery",
        "Dear {recipient}, The mains supply at QNBN's Lusail CO failed and the site runs on its batteries. Your racks there are powered from the -48 V plant. Generator: Gulf MEP Services is on the way with a portable generator. Mains: {Kahramaa restoration} We will update you every 30 minutes until the site is back on the mains. {agent}, QNBN Major Incident Communications",
      ],
      [
        "s5",
        "Lusail CO: your colocated equipment on battery",
        "Dear {recipient}, The mains supply at QNBN's Lusail CO failed and the site runs on its batteries. Your racks there are powered from the -48 V plant. Generator: Gulf MEP Services is on the way with a portable generator. Mains: {Kahramaa restoration} We will update you every 30 minutes until the site is back on the mains. {agent}, QNBN Major Incident Communications",
      ],
      [
        "s6",
        "Triaged: Lusail CO on batteries",
        "Dear {recipient}, 42 alarms → 1 root cause (97% noise removed): LOS on every fibre of the cable at once. Kahramaa: {Kahramaa restoration} Clients told: c_test_op1 and c_test_op2. {agent}, NOC Incident Agent",
      ],
    ],
    degrade: [
      [
        "s3",
        "Preventive repair on cable WB-MS-01: no impact now",
        "Dear {recipient}, QNBN's fibre monitoring sees the loss rising on cable WB-MS-01 at 2.60 km, which carries A-1, A-2, A-3 and A-4. Your service is not affected. We are booking a preventive repair in the 00:00–05:00 window ({Splicing slot}) and will send you the planned-works notice with the exact window. {agent}, QNBN Major Incident Communications",
      ],
      [
        "s4",
        "Preventive repair on cable WB-MS-01: no impact now",
        "Dear {recipient}, QNBN's fibre monitoring sees the loss rising on cable WB-MS-01 at 2.60 km, which carries B-1. Your service is not affected. We are booking a preventive repair in the 00:00–05:00 window ({Splicing slot}) and will send you the planned-works notice with the exact window. {agent}, QNBN Major Incident Communications",
      ],
      [
        "s5",
        "Triaged: Loss rising on WB-MS-01",
        "Dear {recipient}, 42 alarms → 1 root cause (97% noise removed): LOS on every fibre of the cable at once. Splicing slot: {Splicing slot} Clients told: Client A and Client B. {agent}, NOC Incident Agent",
      ],
    ],
    prevent: [
      [
        "s6",
        "Planned works notice: preventive repair on WB-MS-01, Thu 26 Nov 01:00–04:00",
        "Dear {recipient}, QNBN will carry out a preventive repair on cable WB-MS-01 (West Bay–Msheireb core) during Thu 26 Nov 01:00–04:00 (Doha time), before a degrading fibre breaks. Your circuits on it: A-1 and A-2. A-1 may see up to 15 minutes' interruption. If this window clashes with critical activity, tell us within 3 working days and we will propose another. {agent}, QNBN Major Incident Communications",
      ],
      [
        "s7",
        "Planned works notice: preventive repair on WB-MS-01, Thu 26 Nov 01:00–04:00",
        "Dear {recipient}, QNBN will carry out a preventive repair on cable WB-MS-01 (West Bay–Msheireb core) during Thu 26 Nov 01:00–04:00 (Doha time), before a degrading fibre breaks. Your circuits on it: B-1. They switch to their diverse route: no interruption expected. If this window clashes with critical activity, tell us within 3 working days and we will propose another. {agent}, QNBN Major Incident Communications",
      ],
    ],
    conflict: [
      [
        "sn1",
        "Planned works moved: CR-1001 now Sun 6 Dec 01:00–03:00",
        "Dear {recipient}, The planned works CR-1001 (DWDM firmware, Doha core ring) move from Thu 26 Nov 01:00–03:00 to Sun 6 Dec 01:00–03:00 (Doha time), so that no other works overlap them. Your circuits: A-1 and A-2. If the new window clashes with critical activity, tell us within 3 working days and we will propose another. {agent}, QNBN Major Incident Communications",
      ],
      [
        "sn2",
        "Planned works moved: CR-1001 now Sun 6 Dec 01:00–03:00",
        "Dear {recipient}, The planned works CR-1001 (DWDM firmware, Doha core ring) move from Thu 26 Nov 01:00–03:00 to Sun 6 Dec 01:00–03:00 (Doha time), so that no other works overlap them. They touch services that use this route or site. If the new window clashes with critical activity, tell us within 3 working days and we will propose another. {agent}, QNBN Major Incident Communications",
      ],
    ],
  },
  autonomy: {
    vip: [
      "Platinum arrival at 14:30: Mr. Omar Haddad · welcome preparation",
      "Platinum arrival: prepare the welcome",
      "Autonomous operations · the agents acted on a signal",
      "facts: Guest = Mr. Omar Haddad | Arrival = 14:30 | Room = 1204 | Stay = Deluxe Sea View King · 3 night(s)",
      "list What to do: Feather-free pillows | Late breakfast | Arabic newspapers | Quiet room | Sparkling water | Welcome amenity: dates, chilled water and a handwritten card from the General Manager",
      "Sent automatically by Reem, Front Office Agent, under the hotel's autonomous-operations policy.",
    ],
    vipLater: [
      "Platinum arrival today: Mr. Omar Haddad · welcome preparation",
      "Platinum arrival: prepare the welcome",
      "Autonomous operations · the agents acted on a signal",
      "facts: Guest = Mr. Omar Haddad | Arrival = today | Room = to be assigned | Stay = Deluxe Sea View King · 1 night(s)",
      "list What to do: Welcome amenity: dates, chilled water and a handwritten card from the General Manager",
      "Sent automatically by Reem, Front Office Agent, under the hotel's autonomous-operations policy.",
    ],
    recovery: [
      "Service recovery today: Ms. Aisha Al-Kuwari, room 0907",
      "A guest needs a personal follow-up",
      "Autonomous operations · the agents acted on a signal",
      "facts: Guest = Ms. Aisha Al-Kuwari · Platinum | Room = 0907 | Conversation = Noise from the room next door",
      "list What to do: The guest could not sleep and is upset. | Offer a quieter room | Comp the breakfast",
      "Sent automatically by Layla, Guest Concierge Agent, under the hotel's autonomous-operations policy.",
    ],
    recoveryOut: [
      "Service recovery today: Ms. Aisha Al-Kuwari",
      "A guest needs a personal follow-up",
      "Autonomous operations · the agents acted on a signal",
      "facts: Guest = Ms. Aisha Al-Kuwari · Platinum | Room = not in house | Conversation = A call",
      "list What to do: ",
      "Sent automatically by Layla, Guest Concierge Agent, under the hotel's autonomous-operations policy.",
    ],
  },
  concierge: [
    [
      "RE: Airport transfer",
      "A reply from Layla",
      "AT-12345 · Deluxe Sea View King",
      "Dear Mr. Omar Haddad,",
      "Thank you for your email.",
      "Your transfer is booked for 14:00.",
      "See you soon.",
      "Warm regards, Layla, your AI concierge at Al Thuraya Grand Hotel & Resorts.",
    ],
    [
      "RE: Question about a stay",
      "A reply from Layla",
      "Al Thuraya Grand Hotel & Resorts",
      "Dear Sara Two,",
      "Hello there",
      "Warm regards, Layla, your AI concierge at Al Thuraya Grand Hotel & Resorts.",
    ],
    [
      "RE: Your email",
      "A reply from Layla",
      "Al Thuraya Grand Hotel & Resorts",
      "Hello,",
      "Hi",
      "Warm regards, Layla, your AI concierge at Al Thuraya Grand Hotel & Resorts.",
    ],
    [
      "RE: ",
      "A reply from Layla",
      "Al Thuraya Grand Hotel & Resorts",
      "Dear Yusuf,",
      "Hi",
      "Warm regards, Layla, your AI concierge at Al Thuraya Grand Hotel & Resorts.",
    ],
  ],
  inbox: {
    subjects: [
      "RE: Invoice INV-7781",
      "RE: Invoice INV-7781",
      "RE: [2]: Bestellung",
      "RE: ",
    ],
    alarm: [
      null,
      "Alarm ALM-26-0007 received",
      "Fibre cut runbook",
      "Fibre cut runbook started: the crew is on its way.",
    ],
    alarmNoRunbook: [
      null,
      "Alarm ALM-26-0008 received",
      "Monitoring alarm",
      "A person will look at it.",
    ],
    approved: [
      null,
      "Invoice approved for payment",
      "INV-7781 · PO-26-0188",
      "Dear Gulf FiberWorks team, thank you for your invoice. It matches our purchase order and is approved for payment.",
      "facts: Invoice = INV-7781 | Purchase order = PO-26-0188 | Amount = QAR 12,300.00 | Payment due = Sun 20 Dec | Payment terms = Net 30",
      "callout ok Approved for payment: Checked by Amira, our Finance agent: an approved order, the same supplier, the amount within tolerance and not invoiced before.",
    ],
    approvedNoNumber: [
      null,
      "Invoice approved for payment",
      "Invoice · PO-26-0188",
      "Dear Gulf FiberWorks team, thank you for your invoice. It matches our purchase order and is approved for payment.",
      "facts: Invoice = INV-7781 | Purchase order = PO-26-0188 | Amount = QAR 12,300.00 | Payment due = Sun 20 Dec | Payment terms = Net 30",
      "callout ok Approved for payment: Checked by Amira, our Finance agent: an approved order, the same supplier, the amount within tolerance and not invoiced before.",
    ],
    query: [
      null,
      "Invoice not approved yet",
      "INV-7781 · PO-26-0188",
      "Dear Gulf FiberWorks team, thank you for your invoice INV-7781. We could not approve it for payment yet.",
      "list What we found: Amount within tolerance: Invoice QAR 13,900.00 · order QAR 12,300.00",
      "Please send a corrected invoice as a reply to this email, quoting purchase order PO-26-0188. A member of our finance team has the details.",
    ],
    queryNoNumber: [
      null,
      "Invoice not approved yet",
      "Invoice · PO-26-0188",
      "Dear Gulf FiberWorks team, thank you for your invoice. We could not approve it for payment yet.",
      "list What we found: Amount within tolerance: Invoice QAR 13,900.00 · order QAR 12,300.00",
      "Please send a corrected invoice as a reply to this email, quoting purchase order PO-26-0188. A member of our finance team has the details.",
    ],
    complaintAnswered: [
      "Guest complaint by email: Ms. Aisha Al-Kuwari, room 0907",
      "A guest complaint arrived by email",
      "Please follow up personally today",
      "facts: Guest = Ms. Aisha Al-Kuwari · Gold | Room = 0907 | Booking = AT-99881 | Mission = null | Mood = negative",
      "callout warn What the guest wrote: The room was not ready.",
      "Layla answered the guest by email and acted on what can be fixed now; please follow up personally today.",
    ],
    complaintUnknown: [
      "Guest complaint by email: A guest",
      "A guest complaint arrived by email",
      "Please follow up personally today",
      "facts: Guest = A guest | Room = null | Booking = null | Mission = null | Mood = negative",
      "callout warn What the guest wrote: The room was not ready.",
      "It came from an address the hotel did not email, so nothing was sent back: please check who wrote before you reply.",
    ],
  },
};
const UNAVAILABLE = "I'm sorry, I can't look that up right now. A colleague from the front desk will get back to you shortly.";

test("Admin › Messages: a card for each message, read by Global Administrators only, with an example for every placeholder", () => {
  const telecom = settings.view({ admin: true, edition: "telecom" }).groups.filter((g) => GROUPS.includes(g.id));
  assert.deepEqual(telecom.map((g) => g.id).sort(), [...GROUPS].sort());
  assert.ok(telecom.every((g) => g.area === "Messages"));
  assert.deepEqual(telecom.filter((g) => !g.applies).map((g) => g.id), ["messages.autonomy"], "the hotel's autonomous actions fold away in QNBN's edition");
  const hotel = settings.view({ admin: true, edition: "hospitality" }).groups.filter((g) => GROUPS.includes(g.id));
  assert.deepEqual(hotel.filter((g) => !g.applies).map((g) => g.id).sort(), ["messages.incident", "messages.noc.triage", "messages.noc.works", "messages.regulator", "messages.rfo"], "QNBN's war room and missions fold away in the hotel's");
  assert.equal(settings.view({ admin: false }).groups.some((g) => GROUPS.includes(g.id)), false, "only the server and Global Administrators read the wording");
  for (const g of telecom) for (const f of g.fields) for (const p of f.placeholders) assert.ok(f.sample[p] != null && f.placeholderHelp[p], `${g.id}.${f.key}: an example and an explanation for {{${p}}}`);
});

test("until an administrator saves, every message says exactly what the code always wrote", async () => {
  const room = warRoom();
  assert.deepEqual(room.incident, EXPECTED.incident);
  assert.deepEqual(room.regulator, EXPECTED.regulator);
  assert.deepEqual(room.rfo, EXPECTED.rfo);
  assert.deepEqual(room.sla, EXPECTED.sla);
  assert.deepEqual(await cards(), EXPECTED.cards);
  assert.deepEqual(missions(), EXPECTED.missions);
  assert.deepEqual(autonomy(), EXPECTED.autonomy);
  assert.deepEqual(concierge(), EXPECTED.concierge);
  assert.equal(conciergeMessages.value("unavailable"), UNAVAILABLE);
  assert.deepEqual(inbox(), EXPECTED.inbox);
});

test("a saved template reaches the next message; back to the defaults, the code's words return", async () => {
  await settings.save("messages.incident", { firstIntro: "{{firstName}}, major incident {{ref}} affects {{client}}{{ticketNote}}.", ticketNote: "(ticket {{ticket}})", signOff: "{{manager}}, {{managerTitle}}\nQNBN NOC" }, { name: "Admin" });
  const notice = said(W.updateEmail(ACTIVE, VODAFONE, { n: 1, final: false, to: KHALID, nextAt: "2026-11-23T13:10:00.000Z" }));
  assert.equal(notice[3], "Khalid, major incident MI-26-0042 affects Vodafone Qatar (ticket TT-26-1042).");
  assert.deepEqual(notice.slice(-2), ["Dr. Mariam Al-Sulaiti, Duty NOC Manager", "QNBN NOC"], "a line of its own is a paragraph of its own");
  await settings.save("messages.regulator", { partner: "QNBN {{ref}}: {{down}} down, {{rerouted}} rerouted." });
  assert.equal(W.craPartnerText(ACTIVE), "QNBN MI-26-0042: 1 down, 2 rerouted.");
  await settings.save("messages.rfo", { subject: "RFO {{number}} for {{client}}" });
  assert.equal(W.rfoEmail(RFO, VODAFONE, { to: KHALID, link: null }).subject, "RFO RFO-26-0042 for Vodafone Qatar");

  await settings.save("messages.humanloop.teams", { take: "Mine", footer: "{{product}} · {{id}}" });
  const alert = card({}, { canAct: true });
  assert.ok(alert.includes("Mine") && alert.includes("QNBN AI Workforce · HL-1A2B3C"), alert.join(" / "));
  await settings.save("messages.teams", { answerTitle: "Sorry {{name}}, no answer this time" });
  assert.equal(errorReply(CTX, ME).summary, "Sorry Fatima, no answer this time");

  await settings.save("messages.noc.works", { preventInterruption: "{{down}}: up to 10 minutes' break", movedSubject: "Works {{id}} moved to {{to}}" });
  const [prevent] = missionEmails(P.preventScenario(PREVENT));
  assert.match(prevent[2], /Your circuits on it: A-1 and A-2\. A-1: up to 10 minutes' break\./);
  assert.equal(missionEmails(P.conflictScenario(CONFLICT))[0][1], "Works CR-1001 moved to Sun 6 Dec 01:00–03:00");
  await settings.save("messages.noc.triage", { managerSubject: "Triage done: {{title}}" });
  assert.equal(missionEmails(P.triageScenario(CUT)).at(-1)[1], "Triage done: Fibre cut on LUS-WB-02");

  await settings.save("messages.autonomy", { vipSubject: "VIP {{name}} arriving {{arrival}}", vipAmenity: "", signOff: "{{agent}} ({{agentTitle}})" });
  const vip = said(A.vipEmail(ARRIVAL, GUEST));
  assert.equal(vip[0], "VIP Mr. Omar Haddad arriving at 14:30");
  assert.equal(vip.at(-2), "list What to do: Feather-free pillows | Late breakfast | Arabic newspapers | Quiet room | Sparkling water", "an amenity left empty leaves the list");
  assert.equal(vip.at(-1), "Reem (Front Office Agent)");
  await settings.save("messages.concierge", { subject: "Your email: {{subject}}", greeting: "Hi {{name}}!", signOff: "{{agent}}\n{{organisation}}", unavailable: "One moment please: {{agent}} will be back shortly." });
  const reply = said(conciergeReply({ contact: stranger("sara@example.com", "Sara Two"), to: "sara@example.com", text: "Hello there", replyTo: { subject: "Fw: Question about a stay" } }));
  assert.deepEqual([reply[0], reply[3], ...reply.slice(-2)], ["Your email: Question about a stay", "Hi Sara Two!", "Layla", "Al Thuraya Grand Hotel & Resorts"]);
  assert.equal(conciergeMessages.value("unavailable"), "One moment please: {{agent}} will be back shortly.");
  await settings.save("messages.inbox", { replySubject: "AW: {{subject}}", alarmNoRunbook: "Alarm noted" });
  assert.equal(I.replySubject("RE: Invoice INV-7781 · Ref WF-1A2B3C"), "AW: Invoice INV-7781");
  assert.equal(I.alarmAck({ id: "ALM-1", scenarioName: null, reply: "x" }).subheading, "Alarm noted");
  await settings.save("messages.invoices", { queryClosing: "Please reply with a corrected invoice for {{po}}.\nThank you, {{agent}}" });
  assert.deepEqual(said(I.invoiceQuery(invoice("INV-7781", { found: MISMATCH }))).slice(-2), ["Please reply with a corrected invoice for PO-26-0188.", "Thank you, Amira"]);
  await settings.save("messages.complaints", { subject: "Complaint: {{name}}{{room}}", noName: "Someone" });
  assert.equal(I.complaintAlert({ guest: null, name: null, mission: null, mood: "negative", wrote: "x", answered: false }).subject, "Complaint: Someone");

  for (const id of [...GROUPS, "messages.humanloop.teams"]) await settings.reset(id);
  assert.deepEqual(warRoom().incident, EXPECTED.incident);
  assert.deepEqual(await cards(), EXPECTED.cards);
  assert.deepEqual(missions(), EXPECTED.missions);
  assert.deepEqual(autonomy(), EXPECTED.autonomy);
  assert.deepEqual(concierge(), EXPECTED.concierge);
  assert.deepEqual(inbox(), EXPECTED.inbox);
});

test("the mailer escapes the words and the values: markup in a template or an incident stays text", async () => {
  await settings.save("messages.incident", { signOff: "{{sender}} <b>QNBN</b> & partners" });
  const email = W.updateEmail({ ...ACTIVE, title: "Cut <script>alert(1)</script>" }, VODAFONE, { n: 1, final: false, to: KHALID, nextAt: null });
  const { html } = renderEmail({ agentKey: "concierge", ...email, to: { name: KHALID.name } });
  assert.ok(!html.includes("<script>") && !html.includes("<b>QNBN</b>"));
  assert.ok(html.includes("Cut &lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.ok(html.includes("Rania &lt;b&gt;QNBN&lt;/b&gt; &amp; partners"));
  await settings.reset("messages.incident");
});

test("a template may use only the placeholders its message fills in, and keeps what the message needs", async () => {
  await assert.rejects(settings.save("messages.incident", { downText: "Your ticket {{ticket}}" }), /Some services down: unknown placeholder \{\{ticket\}\}/);
  await assert.rejects(settings.save("messages.inbox", { alarmHeading: "Alarm about {{subject}}" }), /Alarm acknowledgement: heading: unknown placeholder \{\{subject\}\}/);
  await assert.rejects(settings.save("messages.complaints", { noName: "{{name}}" }), /unknown placeholder \{\{name\}\} \(it can use none\)/);
  await assert.rejects(settings.save("messages.concierge", { subject: "RE: {{guest}}" }), /Subject: unknown placeholder \{\{guest\}\}/);
  await assert.rejects(settings.save("messages.autonomy", { vipSubject: "  " }), /Platinum arrival: subject: required/);
  await assert.rejects(settings.save("messages.noc.works", { movedCircuits: "{{cable}}" }), /unknown placeholder \{\{cable\}\}/);
  assert.deepEqual(inbox(), EXPECTED.inbox, "nothing of a refused save is kept");
  assert.deepEqual(missions(), EXPECTED.missions);
});

test("the war room's service credits follow the SLA saved in Admin › Processes", async () => {
  assert.equal(W.creditRule(), EXPECTED.sla.rule);
  await settings.save("process.sla", { credits: [{ upToHours: 3, sharePct: 10 }], creditBeyondPct: 25 });
  assert.equal(W.creditRule(), "SLA annex: 10% or 25% of a connection's monthly charge when its repair is up to 3 or more hours late. Repair targets: 24 working hours (standard licence SLA), 12 hours (Enhanced sub-frame) or 6 hours (Critical: UGN, health and security), in calendar hours for the sub-frame agreements.");
  const room = W.roomCredits(DOWN_ROOM, DOWN_AT);
  assert.equal(room.rule, W.creditRule());
  assert.equal(room.cap, room.circuits.reduce((sum, c) => sum + Math.round(c.monthlyQar * 0.25), 0), "the cap is the last band's share");
  assert.ok(room.cap > EXPECTED.sla.cap);
  await settings.save("process.sla", {
    profiles: [
      { profile: "Standard", label: "Standard (licence SLA)", hours: 24, clock: "working" },
      { profile: "Enhanced", label: "Enhanced (sub-frame agreement)", hours: 10, clock: "working" },
      { profile: "Critical", label: "Critical (UGN, health and security)", hours: 6, clock: "calendar" },
    ],
  });
  assert.match(W.creditRule(), /Repair targets: 24 working hours \(standard licence SLA\), 10 working hours \(Enhanced sub-frame\) or 6 hours \(Critical: UGN, health and security\), in calendar hours for the Critical sub-frame agreement\.$/);
  await settings.reset("process.sla");
  assert.deepEqual(credits(), EXPECTED.sla);
});
