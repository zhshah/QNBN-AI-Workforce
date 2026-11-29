// The wording in Admin › Messages of what a person is told about the task an agent hands them (SMS, WhatsApp, email and
// the card in Microsoft Teams and the app where it is marked done), what the NOC missions ask a person to approve, and the
// trouble ticket the NOC triage opens. Until a Global Administrator saves other words, each says exactly what the code
// always wrote (frozen here from the code before the templates); a saved template reaches the next message; a template
// may use only its message's placeholders. Nothing is sent: the mission engine and Access management are stubbed, and the
// scratch files are deleted at the end.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
delete process.env.D365_READ_URL;
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "message-templates-tasks-"));
Object.assign(process.env, { SETTINGS_FILE: path.join(DIR, "settings.json"), HUMAN_LOOP_FILE: path.join(DIR, "human-loop.json"), NOC_DATA_DIR: DIR, QNBN_FILE: path.join(DIR, "qnbn.json"), INDUSTRY_FILE: path.join(DIR, "industry.json") });
process.on("exit", () => fs.rmSync(DIR, { recursive: true, force: true }));

const { config } = await import("../server/config.js");
config.publicHost = "console.example.test";
const { settings } = await import("../server/settings.js");
const { hotelClock } = await import("../server/clock.js");
const { CONTACTS } = await import("../server/personas.js");
await import("../server/workflows.js");
const { agentAccess } = await import("../server/agent-access.js");
const { runHumanForTests: runHuman } = await import("../server/playbooks/custom.js");
const P = await import("../server/noc/noc-playbooks.js");
await settings.load();

const GROUPS = ["messages.tasks", "messages.noc.tickets", "messages.noc.approvals"];

// ---------- a person's task: the real step, at 14:05, with its engine and Access management stubbed ----------
hotelClock.minutes = () => 845;
hotelClock.exact = () => 845;
hotelClock.hhmm = () => "14:05";
const requests = [];
agentAccess.request = async (spec) => (requests.push(spec), { id: `AR-${requests.length}`, what: spec.what, at: "2026-11-26T11:05:00.000Z", clock: "14:05" });
agentAccess.wait = async () => true;
agentAccess.get = () => ({ status: "approved", decidedBy: "Rajesh Menon", via: "app", comment: "Closure dry" });
agentAccess.withdraw = async () => {};
const missions = new Map();
const sent = [];
const engine = {
  get: (id) => missions.get(id),
  update: async (id, fn) => (fn(missions.get(id)), missions.get(id)),
  step: (x, key, patch) => Object.assign(x.steps.find((s) => s.key === key), patch),
  permitted: async () => ({ ok: true }),
  email: async (_id, spec) => (sent.push(spec), { id: "EM-1", status: "preview", reason: "No sending mailbox is set up", deliveredTo: null }),
  whatsapp: async (_id, spec) => (sent.push(spec), { status: "sent" }),
  sms: async (_id, spec) => (sent.push(spec), { status: "sent" }),
};
// What an email says, a line each: its subject and headings, then its blocks (a table as its rows).
const said = (email) => [email.subject, email.heading, email.subheading, ...email.blocks.map((b) => (b.type === "facts" ? `facts: ${b.rows.map(([label, value]) => `${label} = ${value}`).join(" | ")}` : b.text))];
// A contact who has a mobile number (the directory's own contacts have none here).
CONTACTS.test_engineer = { key: "test_engineer", name: "Khalid Al-Marri", role: "Splicing team lead", phone: "+97455500003", email: "khalid@example.invalid" };
const TASK = { id: "s1", type: "human", agent: "transport", to: "test_engineer", title: "Check splice closure SC-WB-12 in MH-WB-33 for water", message: "Humidity rising in SC-WB-12: the closure's sensor reads 88% after rain. {agent} needs your report.", dueMinutes: 60, capture: "Closure check", next: "s2", otherwise: "sstop" };
let n = 0;
/** Hands the task over in a mission of its own: where it goes next, what the person was sent (a text or an email) and the card. */
const handOver = async (step) => {
  const id = `WF-TASK${++n}`;
  missions.set(id, { id, lead: "transport", status: "working", steps: [], calls: [], data: { scenario: { name: "Triage: Humidity rising in SC-WB-12", steps: [step] }, visits: [], log: [] } });
  const before = sent.length;
  const next = await runHuman(engine, id, step);
  const told = sent.slice(before)[0] ?? null;
  return { next, told: told ? (told.blocks ? said(told) : told.text) : null, card: requests.at(-1).payload.card };
};
const COLLEAGUE = { ...TASK, to: undefined, assignee: { name: "Fatima Al-Marri", id: "u-1", upn: "fatima@example.invalid" } };
const tasks = async () => ({
  sms: await handOver(TASK),
  whatsapp: await handOver({ ...TASK, channel: "whatsapp" }),
  email: await handOver({ ...TASK, channel: "email" }),
  noPhone: await handOver({ ...TASK, to: "duty_engineer" }),
  bare: await handOver({ ...TASK, message: "", dueMinutes: null }),
  bareEmail: await handOver({ ...TASK, to: "duty_engineer", message: "", dueMinutes: null, capture: null }),
  colleague: await handOver(COLLEAGUE),
});

// ---------- the NOC missions: the trouble ticket the triage opens, and the approvals ----------
const GROUP = { title: "Fibre cut on LUS-WB-02", compression: "42 alarms → 1 root cause", noiseRemovedPct: 97, reasoning: "LOS on every fibre of the cable at once.", confidence: 0.96, sources: "RFTS, OTDR", count: 42, firstAt: "2026-11-23T12:24:00.000Z", target: "LUS-WB-02", type: "cable" };
const circuit = (id, client, criticality, state = "down") => ({ id, client, criticality, state, contact: `c_test_${id}` });
const SERVICE = { id: "UGN-MOI-P01", client: "UGN", criticality: "critical", count: 6 };
const CUT = {
  group: GROUP,
  kind: "cut",
  cable: { id: "LUS-WB-02", name: "Lusail–West Bay trunk", fibres: 288 },
  closure: null,
  site: null,
  cell: null,
  km: 7.05,
  near: { id: "SC-LUS-07", manhole: "MH-LUS-118", km: 7.1 },
  circuits: [circuit("UGN-MOI-P01", "UGN", "critical"), circuit("HMC-LUS-HC", "HMC", "critical", "rerouted"), circuit("ASH-ITS-2", "Ashghal", "critical"), circuit("VFQ-LUS-06", "Vodafone", "high")],
  mi: null,
  service: SERVICE,
  permit: { id: "DP-26-4644", holder: "Lusail Infra Contractors", km: 7 },
  clients: [],
  operators: [],
};
const CUT_ONE = { ...CUT, km: null, near: null, circuits: [circuit("VFQ-LUS-06", "Vodafone", "high")], service: { ...SERVICE, id: "VFQ-LUS-06" } };
const DEGRADE = { ...CUT, group: { ...GROUP, title: "Loss rising on WB-MS-01", target: "WB-MS-01", reasoning: "Loss up 2.8 dB at 2.60 km in 6 hours." }, kind: "degrade", cable: { id: "WB-MS-01", name: "West Bay–Msheireb core", fibres: 144 }, km: 2.6, near: { id: "SC-WB-12", manhole: "MH-WB-33", km: 2.62 }, permit: null, circuits: [circuit("A-1", "Client A", "critical"), circuit("B-1", "Client B", "high", "rerouted")] };
const WATER = { ...DEGRADE, group: { ...DEGRADE.group, title: "Water in SC-WB-12", target: "SC-WB-12", type: "closure" }, kind: "water", closure: { id: "SC-WB-12", manhole: "MH-WB-33", km: 2.62 }, incident: { id: "NI-W1", target: "SC-WB-12" } };
const WATER_BARE = { ...WATER, closure: null, km: null, near: null, incident: { id: "NI-W2", target: "SC-AS-07" } };
const DIG = { ...DEGRADE, group: { ...DEGRADE.group, title: "Excavation near WB-MS-01" }, kind: "dig", permit: { id: "DP-26-1001", holder: "Ashghal roads", km: 2.5 } };
const POWER = { ...CUT, group: { ...GROUP, title: "Lusail CO on batteries", type: "DC power plant", target: "CO-LS", reasoning: "Mains lost at 15:24; generator G1 did not start." }, kind: "power", cable: null, km: null, near: null, site: { id: "CO-LS", name: "Lusail CO" }, circuits: [], permit: null };
const LINKED = { ...CUT, mi: { id: "MI-26-0042", tickets: ["TT-1", "TT-2"] } };
const FLAP = { ...CUT, group: { ...GROUP, title: "gNB GNB-LUS-031 flapping", type: "5G site", target: "GNB-LUS-031", count: 12, firstAt: "2026-11-23T11:02:00.000Z" }, kind: "flap", cable: null, km: null, near: null, permit: null, circuits: [], cell: { id: "GNB-LUS-031", operator: "Ooredoo", cluster: "Lusail Marina", partner: "ooredoo-noc" } };
// The ticket a triage opens (its step title, priority, subject and text), how the mission describes itself and what the
// duty NOC manager is emailed: the last two say whether a ticket was opened.
const ticketOf = (s) => s.steps.filter((x) => x.type === "record").map((x) => [x.title, x.record.priority, x.record.subject, x.record.text]);
const ticket = (f) => {
  const s = P.triageScenario(f);
  return { ticket: ticketOf(s), description: s.description, manager: s.steps.filter((x) => x.type === "email").at(-1)?.message ?? null };
};
const tickets = () => ({
  cut: ticket(CUT),
  cutOne: ticket(CUT_ONE),
  degrade: ticket(DEGRADE),
  water: ticket(WATER),
  waterBare: ticket(WATER_BARE),
  dig: ticket(DIG),
  power: ticket(POWER),
  powerNoSite: ticket({ ...POWER, site: null }),
  linked: ticket(LINKED),
  noService: ticket({ ...CUT, service: null }),
  flap: ticket({ ...FLAP, service: SERVICE }),
});
const PREVENT = {
  at: "2026-11-23T08:00:00.000Z",
  kind: "degrade",
  cable: { id: "WB-MS-01", name: "West Bay–Msheireb core", fromName: "West Bay CO", toName: "Msheireb CO", tier: "trunk", fibres: 144, ring: "Doha core ring", result: "Loss rising", deltaDb: 2.8 },
  km: 2.6,
  lossDb: 2.8,
  cause: "a stressed splice",
  near: { id: "SC-WB-12", manhole: "MH-WB-33", distanceM: 40 },
  nearClosure: true,
  permits: [],
  circuits: [
    { id: "A-1", state: "unprotected" },
    { id: "A-2", state: "protected" },
    { id: "B-1", state: "protected" },
  ],
  unprotected: 1,
  protected: 2,
  monthlyAtRiskQar: 85000,
  clients: [],
  window: { window: "Thu 26 Nov 01:00–04:00" },
  quote: { joints: 12, text: "Call-out QAR 4,500 + 12 fibre joints × QAR 650 = QAR 7,800 + Closure re-entry kit QAR 950", total: 13250 },
  incident: null,
};
const PREVENT_DUCT = { ...PREVENT, near: { id: "SC-WB-12", manhole: "MH-WB-33", distanceM: 240 }, nearClosure: false, circuits: [{ id: "A-1", state: "unprotected" }], unprotected: 1, protected: 0, quote: { joints: 12, text: "Call-out QAR 4,500 + 12 fibre joints × QAR 650 = QAR 7,800 + Excavation 6 m × QAR 1,200 = QAR 7,200 + Duct repair QAR 1,600", total: 21100 } };
const PREVENT_WATER = { ...PREVENT, kind: "water", km: null, near: null, nearClosure: false, window: null, quote: { joints: 12, text: "Call-out QAR 4,500 + 12 fibre joints × QAR 650 = QAR 7,800 + Pump out the manhole QAR 900 + Closure reseal kit QAR 1,850", total: 15050 } };
const CONFLICT = {
  conflict: { id: "protection-path:X", rule: "protection-path", label: "Both paths of a critical circuit", severity: "critical", title: "Both paths of UGN-MOI-P01 on one night", reason: "Both paths would be down at once.", advice: "Move CR-1001.", night: "2026-11-25", nightLabel: "Wed 25 → Thu 26 Nov" },
  items: [],
  moved: [
    { id: "CR-1001", type: "DWDM firmware", where: "Doha core ring", from: "Thu 26 Nov 01:00–03:00", to: "Sun 6 Dec 01:00–03:00", notice: 10, source: "cab", clients: [], circuits: [] },
    { id: "CR-1002", type: "GPON OLT upgrade", where: "Lusail CO", from: "Thu 26 Nov 02:00–04:00", to: "Fri 27 Nov 02:00–04:00", notice: 1, source: "cab", clients: [], circuits: [] },
  ],
  keep: ["PW-2310"],
  owners: [
    { contact: "c_test_owner", name: "Rajesh Menon", item: "CR-1001", team: "Transmission engineering (core & DWDM)", moving: true },
    { contact: "c_test_owner2", name: "Eng. Hamad Al-Kuwari", item: "CR-1002", team: "Access network engineering (GPON)", moving: true },
    { contact: "c_test_owner3", name: "Dr. Noor Al-Ansari", item: "PW-2310", team: "Fibre maintenance", moving: false },
  ],
  clients: [],
  clientCount: 0,
  criticalMonthlyQar: 0,
  criticalCircuits: [],
};
const CONFLICT_ALL = { ...CONFLICT, moved: [CONFLICT.moved[0]], keep: [], owners: [CONFLICT.owners[0]] };
const approvalsOf = (s) => s.steps.filter((x) => x.type === "approval").map((x) => [x.id, x.title, x.detail]);
const approvals = () => ({
  prevent: approvalsOf(P.preventScenario(PREVENT)),
  preventDuct: approvalsOf(P.preventScenario(PREVENT_DUCT)),
  preventWater: approvalsOf(P.preventScenario(PREVENT_WATER)),
  conflict: approvalsOf(P.conflictScenario(CONFLICT)),
  conflictAll: approvalsOf(P.conflictScenario(CONFLICT_ALL)),
});

// Frozen from the code before the templates (the same inputs, the code's own words).
const EXPECTED = {
  tasks: {
    sms: {
      next: "s2",
      told: "Al Thuraya Grand Hotel & Resorts: a task for you from Karim (AI workforce). Check splice closure SC-WB-12 in MH-WB-33 for water. Humidity rising in SC-WB-12: the closure's sensor reads 88% after rain. Karim needs your report. Needed by 15:05. Reply to your coordinator when it is done.",
      card: {
        kicker: "Task for you",
        title: "Check splice closure SC-WB-12 in MH-WB-33 for water",
        ask: "Asks for Khalid Al-Marri's task to be confirmed: Check splice closure SC-WB-12 in MH-WB-33 for water",
        askSub: "Humidity rising in SC-WB-12: the closure's sensor reads 88% after rain. Karim needs your report.",
        facts: [
          [
            "For",
            "Khalid Al-Marri",
          ],
          [
            "From",
            "Karim, Transport Coordination Agent",
          ],
          [
            "Needed by",
            "15:05",
          ],
          [
            "Report back",
            "Closure check: write it in the comment",
          ],
          [
            "Told by",
            "SMS · SMS sent",
          ],
        ],
      },
    },
    whatsapp: {
      next: "s2",
      told: "Al Thuraya Grand Hotel & Resorts: a task for you from Karim (AI workforce). Check splice closure SC-WB-12 in MH-WB-33 for water. Humidity rising in SC-WB-12: the closure's sensor reads 88% after rain. Karim needs your report. Needed by 15:05. Reply to your coordinator when it is done.",
      card: {
        kicker: "Task for you",
        title: "Check splice closure SC-WB-12 in MH-WB-33 for water",
        ask: "Asks for Khalid Al-Marri's task to be confirmed: Check splice closure SC-WB-12 in MH-WB-33 for water",
        askSub: "Humidity rising in SC-WB-12: the closure's sensor reads 88% after rain. Karim needs your report.",
        facts: [
          [
            "For",
            "Khalid Al-Marri",
          ],
          [
            "From",
            "Karim, Transport Coordination Agent",
          ],
          [
            "Needed by",
            "15:05",
          ],
          [
            "Report back",
            "Closure check: write it in the comment",
          ],
          [
            "Told by",
            "WhatsApp · WhatsApp sent",
          ],
        ],
      },
    },
    email: {
      next: "s2",
      told: [
        "Task for you: Check splice closure SC-WB-12 in MH-WB-33 for water",
        "Task for you: Check splice closure SC-WB-12 in MH-WB-33 for water",
        "Triage: Humidity rising in SC-WB-12",
        "Dear Khalid,",
        "Humidity rising in SC-WB-12: the closure's sensor reads 88% after rain. Karim needs your report.",
        "facts: From = Karim, Transport Coordination Agent | Needed by = 15:05",
        "Please tell your coordinator when it is done, with anything the team should know.",
      ],
      card: {
        kicker: "Task for you",
        title: "Check splice closure SC-WB-12 in MH-WB-33 for water",
        ask: "Asks for Khalid Al-Marri's task to be confirmed: Check splice closure SC-WB-12 in MH-WB-33 for water",
        askSub: "Humidity rising in SC-WB-12: the closure's sensor reads 88% after rain. Karim needs your report.",
        facts: [
          [
            "For",
            "Khalid Al-Marri",
          ],
          [
            "From",
            "Karim, Transport Coordination Agent",
          ],
          [
            "Needed by",
            "15:05",
          ],
          [
            "Report back",
            "Closure check: write it in the comment",
          ],
          [
            "Told by",
            "Email · email preview (No sending mailbox is set up)",
          ],
        ],
      },
    },
    noPhone: {
      next: "s2",
      told: [
        "Task for you: Check splice closure SC-WB-12 in MH-WB-33 for water",
        "Task for you: Check splice closure SC-WB-12 in MH-WB-33 for water",
        "Triage: Humidity rising in SC-WB-12",
        "Dear Rajesh,",
        "Humidity rising in SC-WB-12: the closure's sensor reads 88% after rain. Karim needs your report.",
        "facts: From = Karim, Transport Coordination Agent | Needed by = 15:05",
        "Please tell your coordinator when it is done, with anything the team should know.",
      ],
      card: {
        kicker: "Task for you",
        title: "Check splice closure SC-WB-12 in MH-WB-33 for water",
        ask: "Asks for Rajesh Menon's task to be confirmed: Check splice closure SC-WB-12 in MH-WB-33 for water",
        askSub: "Humidity rising in SC-WB-12: the closure's sensor reads 88% after rain. Karim needs your report.",
        facts: [
          [
            "For",
            "Rajesh Menon",
          ],
          [
            "From",
            "Karim, Transport Coordination Agent",
          ],
          [
            "Needed by",
            "15:05",
          ],
          [
            "Report back",
            "Closure check: write it in the comment",
          ],
          [
            "Told by",
            "Email · email preview (No sending mailbox is set up)",
          ],
        ],
      },
    },
    bare: {
      next: "s2",
      told: "Al Thuraya Grand Hotel & Resorts: a task for you from Karim (AI workforce). Check splice closure SC-WB-12 in MH-WB-33 for water. Reply to your coordinator when it is done.",
      card: {
        kicker: "Task for you",
        title: "Check splice closure SC-WB-12 in MH-WB-33 for water",
        ask: "Asks for Khalid Al-Marri's task to be confirmed: Check splice closure SC-WB-12 in MH-WB-33 for water",
        askSub: null,
        facts: [
          [
            "For",
            "Khalid Al-Marri",
          ],
          [
            "From",
            "Karim, Transport Coordination Agent",
          ],
          [
            "Needed by",
            null,
          ],
          [
            "Report back",
            "Closure check: write it in the comment",
          ],
          [
            "Told by",
            "SMS · SMS sent",
          ],
        ],
      },
    },
    bareEmail: {
      next: "s2",
      told: [
        "Task for you: Check splice closure SC-WB-12 in MH-WB-33 for water",
        "Task for you: Check splice closure SC-WB-12 in MH-WB-33 for water",
        "Triage: Humidity rising in SC-WB-12",
        "Dear Rajesh,",
        "facts: From = Karim, Transport Coordination Agent | Needed by = As soon as you can",
        "Please tell your coordinator when it is done, with anything the team should know.",
      ],
      card: {
        kicker: "Task for you",
        title: "Check splice closure SC-WB-12 in MH-WB-33 for water",
        ask: "Asks for Rajesh Menon's task to be confirmed: Check splice closure SC-WB-12 in MH-WB-33 for water",
        askSub: null,
        facts: [
          [
            "For",
            "Rajesh Menon",
          ],
          [
            "From",
            "Karim, Transport Coordination Agent",
          ],
          [
            "Needed by",
            null,
          ],
          [
            "Report back",
            null,
          ],
          [
            "Told by",
            "Email · email preview (No sending mailbox is set up)",
          ],
        ],
      },
    },
    colleague: {
      next: "s2",
      told: null,
      card: {
        kicker: "Task for you",
        title: "Check splice closure SC-WB-12 in MH-WB-33 for water",
        ask: "Asks you to: Check splice closure SC-WB-12 in MH-WB-33 for water",
        askSub: "Humidity rising in SC-WB-12: the closure's sensor reads 88% after rain. Karim needs your report.",
        facts: [
          [
            "For",
            "Fatima Al-Marri",
          ],
          [
            "From",
            "Karim, Transport Coordination Agent",
          ],
          [
            "Needed by",
            "15:05",
          ],
          [
            "Report back",
            "Closure check: write it in the comment",
          ],
          [
            "Told by",
            null,
          ],
        ],
      },
    },
  },
  tickets: {
    cut: {
      ticket: [
        [
          "Open the trouble ticket on UGN-MOI-P01",
          "P1",
          "Fibre cut on LUS-WB-02 at 7.05 km: 3 circuits down",
          "Fibre cut on LUS-WB-02. 42 alarms → 1 root cause. LOS on every fibre of the cable at once.",
        ],
      ],
      description: "42 alarms → 1 root cause on LUS-WB-02 (Lusail–West Bay trunk). Yousef confirms the root cause and the tickets, Karim dispatches Gulf FiberWorks over A2A, Basel asks Ashghal for an emergency permit and Rania tells the affected clients; the duty NOC manager is told.",
      manager: "Dear {recipient}, 42 alarms → 1 root cause (97% noise removed): LOS on every fibre of the cable at once. Ticket opened on UGN-MOI-P01. Crew: {Crew ETA} Permit: {Emergency permit} {agent}, NOC Incident Agent",
    },
    cutOne: {
      ticket: [
        [
          "Open the trouble ticket on VFQ-LUS-06",
          "P1",
          "Fibre cut on LUS-WB-02: 1 circuit down",
          "Fibre cut on LUS-WB-02. 42 alarms → 1 root cause. LOS on every fibre of the cable at once.",
        ],
      ],
      description: "42 alarms → 1 root cause on LUS-WB-02 (Lusail–West Bay trunk). Yousef confirms the root cause and the tickets, Karim dispatches Gulf FiberWorks over A2A, Basel asks Ashghal for an emergency permit and Rania tells the affected clients; the duty NOC manager is told.",
      manager: "Dear {recipient}, 42 alarms → 1 root cause (97% noise removed): LOS on every fibre of the cable at once. Ticket opened on VFQ-LUS-06. Crew: {Crew ETA} Permit: {Emergency permit} {agent}, NOC Incident Agent",
    },
    degrade: {
      ticket: [
        [
          "Open the trouble ticket on UGN-MOI-P01",
          "P3",
          "Preventive: fibre degrading on WB-MS-01 at 2.60 km",
          "Loss rising on WB-MS-01. 42 alarms → 1 root cause. Loss up 2.8 dB at 2.60 km in 6 hours.",
        ],
      ],
      description: "42 alarms → 1 root cause on WB-MS-01 (West Bay–Msheireb core). Yousef confirms the root cause and the tickets; the duty NOC manager is told.",
      manager: "Dear {recipient}, 42 alarms → 1 root cause (97% noise removed): Loss up 2.8 dB at 2.60 km in 6 hours. Ticket opened on UGN-MOI-P01. Splicing slot: {Splicing slot} {agent}, NOC Incident Agent",
    },
    water: {
      ticket: [
        [
          "Open the trouble ticket on UGN-MOI-P01",
          "P3",
          "Preventive: water in splice closure SC-WB-12",
          "Water in SC-WB-12. 42 alarms → 1 root cause. Loss up 2.8 dB at 2.60 km in 6 hours.",
        ],
      ],
      description: "42 alarms → 1 root cause on WB-MS-01 (West Bay–Msheireb core). Yousef confirms the root cause and the tickets; the duty NOC manager is told.",
      manager: "Dear {recipient}, 42 alarms → 1 root cause (97% noise removed): Loss up 2.8 dB at 2.60 km in 6 hours. Ticket opened on UGN-MOI-P01. Splicing slot: {Splicing slot} {agent}, NOC Incident Agent",
    },
    waterBare: {
      ticket: [
        [
          "Open the trouble ticket on UGN-MOI-P01",
          "P3",
          "Preventive: water in splice closure SC-AS-07",
          "Water in SC-WB-12. 42 alarms → 1 root cause. Loss up 2.8 dB at 2.60 km in 6 hours.",
        ],
      ],
      description: "42 alarms → 1 root cause on WB-MS-01 (West Bay–Msheireb core). Yousef confirms the root cause and the tickets; the duty NOC manager is told.",
      manager: "Dear {recipient}, 42 alarms → 1 root cause (97% noise removed): Loss up 2.8 dB at 2.60 km in 6 hours. Ticket opened on UGN-MOI-P01. Splicing slot: {Splicing slot} {agent}, NOC Incident Agent",
    },
    dig: {
      ticket: [
        [
          "Open the trouble ticket on UGN-MOI-P01",
          "P3",
          "Excavation near trunk WB-MS-01 at 2.60 km: 2 circuits at risk",
          "Excavation near WB-MS-01. 42 alarms → 1 root cause. Loss up 2.8 dB at 2.60 km in 6 hours.",
        ],
      ],
      description: "42 alarms → 1 root cause on WB-MS-01 (West Bay–Msheireb core). Yousef confirms the root cause and the tickets; the duty NOC manager is told.",
      manager: "Dear {recipient}, 42 alarms → 1 root cause (97% noise removed): Loss up 2.8 dB at 2.60 km in 6 hours. Ticket opened on UGN-MOI-P01. Ashghal: {Ashghal stop-work} Standby crew: {Crew on standby} {agent}, NOC Incident Agent",
    },
    power: {
      ticket: [
        [
          "Open the trouble ticket on UGN-MOI-P01",
          "P2",
          "Lusail CO on batteries: colocated equipment at risk",
          "Lusail CO on batteries. 42 alarms → 1 root cause. Mains lost at 15:24; generator G1 did not start.",
        ],
      ],
      description: "42 alarms → 1 root cause on Lusail CO. Yousef confirms the root cause and the tickets; the duty NOC manager is told.",
      manager: "Dear {recipient}, 42 alarms → 1 root cause (97% noise removed): Mains lost at 15:24; generator G1 did not start. Ticket opened on UGN-MOI-P01. Kahramaa: {Kahramaa restoration} {agent}, NOC Incident Agent",
    },
    powerNoSite: {
      ticket: [
        [
          "Open the trouble ticket on UGN-MOI-P01",
          "P2",
          "Central office on batteries: colocated equipment at risk",
          "Lusail CO on batteries. 42 alarms → 1 root cause. Mains lost at 15:24; generator G1 did not start.",
        ],
      ],
      description: "42 alarms → 1 root cause on CO-LS. Yousef confirms the root cause and the tickets; the duty NOC manager is told.",
      manager: "Dear {recipient}, 42 alarms → 1 root cause (97% noise removed): Mains lost at 15:24; generator G1 did not start. Ticket opened on UGN-MOI-P01. Kahramaa: {Kahramaa restoration} {agent}, NOC Incident Agent",
    },
    linked: {
      ticket: [],
      description: "42 alarms → 1 root cause on LUS-WB-02 (Lusail–West Bay trunk). Yousef confirms the root cause and the tickets, Karim dispatches Gulf FiberWorks over A2A, Basel asks Ashghal for an emergency permit and Rania tells the affected clients; the duty NOC manager is told.",
      manager: "Dear {recipient}, 42 alarms → 1 root cause (97% noise removed): LOS on every fibre of the cable at once. Tickets: 2 under MI-26-0042. Crew: {Crew ETA} Permit: {Emergency permit} {agent}, NOC Incident Agent",
    },
    noService: {
      ticket: [],
      description: "42 alarms → 1 root cause on LUS-WB-02 (Lusail–West Bay trunk). Yousef confirms the root cause and the tickets, Karim dispatches Gulf FiberWorks over A2A, Basel asks Ashghal for an emergency permit and Rania tells the affected clients; the duty NOC manager is told.",
      manager: "Dear {recipient}, 42 alarms → 1 root cause (97% noise removed): LOS on every fibre of the cable at once. Crew: {Crew ETA} Permit: {Emergency permit} {agent}, NOC Incident Agent",
    },
    flap: {
      ticket: [],
      description: "42 alarms → 1 root cause on GNB-LUS-031 (Ooredoo, Lusail Marina). Yousef confirms the root cause; the duty NOC manager is told.",
      manager: "Dear {recipient}, 42 alarms → 1 root cause (97% noise removed): LOS on every fibre of the cable at once. Operator: {Operator reply} {agent}, NOC Incident Agent",
    },
  },
  approvals: {
    prevent: [
      [
        "s4",
        "Purchase order to Gulf FiberWorks: preventive repair on WB-MS-01",
        "Call-out QAR 4,500 + 12 fibre joints × QAR 650 = QAR 7,800 + Closure re-entry kit QAR 950 = QAR 13,250, at the framework rates. Within Ziad's limit of QAR 25,000; above it the duty NOC manager approves.",
      ],
      [
        "s5",
        "Approve the planned works on WB-MS-01: Thu 26 Nov 01:00–04:00",
        "Urgent preventive works (48 hours' notice): re-splice the 12 high-loss fibres in the closure. 3 circuits on the cable: 1 without a diverse route (up to 15 minutes' interruption each), 2 switch to their diverse route. Crew: {Crew booking}.",
      ],
    ],
    preventDuct: [
      [
        "s4",
        "Purchase order to Gulf FiberWorks: preventive repair on WB-MS-01",
        "Call-out QAR 4,500 + 12 fibre joints × QAR 650 = QAR 7,800 + Excavation 6 m × QAR 1,200 = QAR 7,200 + Duct repair QAR 1,600 = QAR 21,100, at the framework rates. Within Ziad's limit of QAR 25,000; above it the duty NOC manager approves.",
      ],
      [
        "s5",
        "Approve the planned works on WB-MS-01: Thu 26 Nov 01:00–04:00",
        "Urgent preventive works (48 hours' notice): open the duct, free the crushed section and re-splice the 12 fibres. 1 circuit on the cable: 1 without a diverse route (up to 15 minutes' interruption each), 0 switch to their diverse route. Crew: {Crew booking}.",
      ],
    ],
    preventWater: [
      [
        "s4",
        "Purchase order to Gulf FiberWorks: preventive repair on WB-MS-01",
        "Call-out QAR 4,500 + 12 fibre joints × QAR 650 = QAR 7,800 + Pump out the manhole QAR 900 + Closure reseal kit QAR 1,850 = QAR 15,050, at the framework rates. Within Ziad's limit of QAR 25,000; above it the duty NOC manager approves.",
      ],
      [
        "s5",
        "Approve the planned works on WB-MS-01: the next 00:00–05:00 window",
        "Urgent preventive works (48 hours' notice): pump out the manhole, re-splice the 12 wet fibres and reseal the closure. 3 circuits on the cable: 1 without a diverse route (up to 15 minutes' interruption each), 2 switch to their diverse route. Crew: {Crew booking}.",
      ],
    ],
    conflict: [
      [
        "s5",
        "Approve the move: CR-1001 to Sun 6 Dec 01:00–03:00 and CR-1002 to Fri 27 Nov 02:00–04:00",
        "Both paths of a critical circuit: Both paths of UGN-MOI-P01 on one night. Rajesh Menon and Eng. Hamad Al-Kuwari and Dr. Noor Al-Ansari agreed. PW-2310 keeps its window. Each moved works gets the notice it needs (10 working days, 48 hours for an urgent change).",
      ],
    ],
    conflictAll: [
      [
        "s3",
        "Approve the move: CR-1001 to Sun 6 Dec 01:00–03:00",
        "Both paths of a critical circuit: Both paths of UGN-MOI-P01 on one night. Rajesh Menon agreed. Each moved works gets the notice it needs (10 working days, 48 hours for an urgent change).",
      ],
    ],
  },
};

test("Admin › Messages: a card for each, read by Global Administrators only, with an example for every placeholder", () => {
  const telecom = settings.view({ admin: true, edition: "telecom" }).groups.filter((g) => GROUPS.includes(g.id));
  assert.deepEqual(telecom.map((g) => g.id).sort(), [...GROUPS].sort());
  assert.ok(telecom.every((g) => g.area === "Messages" && g.applies));
  const applies = (edition) => settings.view({ admin: true, edition }).groups.filter((g) => GROUPS.includes(g.id) && g.applies).map((g) => g.id);
  assert.deepEqual(applies("hospitality"), ["messages.tasks"], "every edition's missions hand people tasks; the NOC's fold away");
  assert.deepEqual(applies("banking"), ["messages.tasks"]);
  assert.equal(settings.view({ admin: false }).groups.some((g) => GROUPS.includes(g.id)), false, "only the server and Global Administrators read the wording");
  for (const g of telecom) for (const f of g.fields) for (const p of f.placeholders) assert.ok(f.sample[p] != null && f.placeholderHelp[p], `${g.id}.${f.key}: an example and an explanation for {{${p}}}`);
});

test("until an administrator saves, every message says exactly what the code always wrote", async () => {
  assert.deepEqual(await tasks(), EXPECTED.tasks);
  assert.deepEqual(tickets(), EXPECTED.tickets);
  assert.deepEqual(approvals(), EXPECTED.approvals);
});

test("a saved template reaches the next message; back to the defaults, the code's words return", async () => {
  await settings.save("messages.tasks", { sms: "{{organisation}}: {{agent}} ({{agentTitle}}) has a task for you: {{title}}.{{detail}}{{neededBy}}", neededBy: "By {{due}}, please.", emailSubject: "{{agent}} needs you: {{title}}", emailClosing: "Thank you.\nThe {{organisation}} team", cardKicker: "Your task from {{agent}}", cardAsk: "Please: {{title}}" }, { name: "Admin" });
  const sms = await handOver(TASK);
  assert.equal(sms.told, "Al Thuraya Grand Hotel & Resorts: Karim (Transport Coordination Agent) has a task for you: Check splice closure SC-WB-12 in MH-WB-33 for water. Humidity rising in SC-WB-12: the closure's sensor reads 88% after rain. Karim needs your report. By 15:05, please.");
  assert.deepEqual([sms.card.kicker, sms.card.ask], ["Your task from Karim", EXPECTED.tasks.sms.card.ask], "a template left alone keeps the code's words");
  assert.equal((await handOver({ ...TASK, channel: "whatsapp" })).told, "Al Thuraya Grand Hotel & Resorts: a task for you from Karim (AI workforce). Check splice closure SC-WB-12 in MH-WB-33 for water. Humidity rising in SC-WB-12: the closure's sensor reads 88% after rain. Karim needs your report. By 15:05, please. Reply to your coordinator when it is done.", "the deadline line is the texts' own");
  const email = (await handOver({ ...TASK, channel: "email" })).told;
  assert.deepEqual([email[0], ...email.slice(-2)], ["Karim needs you: Check splice closure SC-WB-12 in MH-WB-33 for water", "Thank you.", "The Al Thuraya Grand Hotel & Resorts team"], "a line of its own is a paragraph of its own");
  assert.equal((await handOver(COLLEAGUE)).card.ask, "Please: Check splice closure SC-WB-12 in MH-WB-33 for water");

  await settings.save("messages.noc.tickets", { cutSubject: "{{cable}}: {{down}} down{{atKm}}", text: "{{reasoning}}\n{{compression}}" });
  assert.deepEqual(ticket(CUT).ticket, [["Open the trouble ticket on UGN-MOI-P01", "P1", "LUS-WB-02: 3 circuits down at 7.05 km", "LOS on every fibre of the cable at once. 42 alarms → 1 root cause"]]);
  assert.equal(ticket(DEGRADE).ticket[0][2], EXPECTED.tickets.degrade.ticket[0][2]);

  await settings.save("messages.noc.approvals", { poTitle: "Sign off the purchase order for {{cable}}: {{total}}", worksDetail: "{{work}} during {{window}}. Crew: {Crew booking}.", moveDetail: "{{owners}} agreed; {{kept}} stays." });
  assert.deepEqual(approvalsOf(P.preventScenario(PREVENT)), [
    ["s4", "Sign off the purchase order for WB-MS-01: QAR 13,250", EXPECTED.approvals.prevent[0][2]],
    ["s5", EXPECTED.approvals.prevent[1][1], "re-splice the 12 high-loss fibres in the closure during Thu 26 Nov 01:00–04:00. Crew: {Crew booking}."],
  ]);
  assert.equal(approvalsOf(P.conflictScenario(CONFLICT))[0][2], "Rajesh Menon and Eng. Hamad Al-Kuwari and Dr. Noor Al-Ansari agreed; PW-2310 stays.");
  assert.deepEqual(approvalsOf(P.conflictScenario(CONFLICT_ALL)), EXPECTED.approvals.conflictAll, "when every works moves, its own words");

  for (const id of GROUPS) await settings.reset(id);
  assert.deepEqual(await tasks(), EXPECTED.tasks);
  assert.deepEqual(tickets(), EXPECTED.tickets);
  assert.deepEqual(approvals(), EXPECTED.approvals);
});

test("a template may use only the placeholders its message fills in, and keeps what the message needs", async () => {
  await assert.rejects(settings.save("messages.tasks", { sms: "Needed by {{due}}: {{title}}" }), /SMS: unknown placeholder \{\{due\}\}/);
  await assert.rejects(settings.save("messages.tasks", { emailSubject: "{{title}}{{detail}}" }), /Email: subject: unknown placeholder \{\{detail\}\}/);
  await assert.rejects(settings.save("messages.tasks", { cardAsk: "{{firstName}}, please: {{title}}" }), /Card: the ask: unknown placeholder \{\{firstName\}\}/);
  await assert.rejects(settings.save("messages.tasks", { cardKicker: "  " }), /Card: above the title: required/);
  await assert.rejects(settings.save("messages.noc.tickets", { waterSubject: "Water on {{cable}}" }), /Water in a splice closure: subject: unknown placeholder \{\{cable\}\}/);
  await assert.rejects(settings.save("messages.noc.approvals", { moveDetailAll: "{{kept}} keeps its window" }), /every works moving: unknown placeholder \{\{kept\}\}/);
  await assert.rejects(settings.save("messages.noc.approvals", { moveTitle: "Approve {{total}}" }), /the move: unknown placeholder \{\{total\}\}/);
  assert.deepEqual(await tasks(), EXPECTED.tasks, "nothing of a refused save is kept");
  assert.deepEqual(tickets(), EXPECTED.tickets);
  assert.deepEqual(approvals(), EXPECTED.approvals);
});
