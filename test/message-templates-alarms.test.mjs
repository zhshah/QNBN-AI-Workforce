// The wording in Admin › Messages of the acknowledgement a monitoring alarm's sender gets, what the war room asks
// Ashghal's permits agent, and what the NOC missions ask partners' AI agents and QNBN's people. Until a Global
// Administrator saves other words, each says exactly what the code always wrote (frozen here from the code before the
// templates); a saved template reaches the next message; a template may use only its message's placeholders. Nothing is
// sent: the alarm's edition, runbooks, missions and decision log are stubbed, and the scratch files are deleted at the end.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
delete process.env.D365_READ_URL;
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "message-templates-alarms-"));
Object.assign(process.env, { SETTINGS_FILE: path.join(DIR, "settings.json"), HUMAN_LOOP_FILE: path.join(DIR, "human-loop.json"), NOC_DATA_DIR: DIR, QNBN_FILE: path.join(DIR, "qnbn.json"), INDUSTRY_FILE: path.join(DIR, "industry.json") });
process.on("exit", () => fs.rmSync(DIR, { recursive: true, force: true }));

const { config } = await import("../server/config.js");
config.publicHost = "console.example.test";
config.hotel.brand = "Contoso Fibre";
const { settings } = await import("../server/settings.js");
const { networkAlarms } = await import("../server/network-alarms.js");
const { industry } = await import("../server/industry.js");
const { designer } = await import("../server/designer.js");
const { workflows } = await import("../server/workflows.js");
const { autonomy } = await import("../server/autonomy.js");
const { hotelClock } = await import("../server/clock.js");
const W = await import("../server/noc/war-room.js");
const P = await import("../server/noc/noc-playbooks.js");
await settings.load();

const GROUPS = ["messages.alarms", "messages.ashghal", "messages.partners", "messages.noc.tasks"];

// ---------- monitoring alarms: the real raise() in the Telecommunications edition, at 14:05 ----------
const RUNBOOK = { id: "SC-TEST-CUT", name: "Fibre cut on a trunk cable", industry: "telecom", leadAgent: "operations", trigger: { type: "signal", signal: { match: "los, fibre cut" } }, subject: { type: "none" }, steps: [{ id: "s1", type: "task", agent: "operations", title: "Confirm" }] };
const CALLING = { ...RUNBOOK, id: "SC-TEST-CALL", name: "Power failure at a central office", steps: [{ id: "s1", type: "call", agent: "transport", contact: "duty_engineer" }] };
const MISSING = { ...RUNBOOK, id: "SC-TEST-GONE", name: "Unknown contact", steps: [{ id: "s1", type: "call", agent: "transport", contact: "nobody_here" }] };
const ALARM = "CRITICAL ALARM · LOS on trunk LUS-WB-02 (Lusail → West Bay), OTDR break at 7.05 km";
// How the runbook's mission goes: it starts, one is already running (the alarm joins it) or it cannot start.
let mission = "start";
industry.active = () => industry.pack("telecom");
designer.editionScenarios = () => [RUNBOOK, CALLING, MISSING];
hotelClock.hhmm = () => "14:05";
autonomy.logSignal = async () => ({ id: "AD-TEST" });
workflows.list = () => (mission === "join" ? [{ id: "WF-7D4E21", type: "custom", status: "working", clock: "13:52", createdAt: new Date(Date.now() - 13 * 60_000).toISOString(), data: { scenarioId: RUNBOOK.id, alarm: { id: "ALM-FIRST1" } } }] : []);
workflows.update = async () => {};
workflows.start = async () => {
  if (mission === "hold") throw Object.assign(new Error("the runbook is paused"), { status: 409 });
  return { id: "WF-3A1B2C" };
};
/** The reply to an alarm raised for a runbook (its random reference written ALM-000000). */
const reply = async (scenarioId, { text = ALARM, as = "start" } = {}) => {
  mission = as;
  const alarm = await networkAlarms.raise({ text, channel: "sms", from: "+97455501234", scenarioId });
  return alarm.reply.replaceAll(alarm.id, "ALM-000000");
};
const alarms = async () => ({
  started: await reply(RUNBOOK.id),
  calling: await reply(CALLING.id),
  unknownCallee: await reply(MISSING.id),
  joined: await reply(RUNBOOK.id, { as: "join" }),
  held: await reply(RUNBOOK.id, { as: "hold" }),
});

// ---------- the war room's requests to Ashghal ----------
const ROOMS = {
  cut: { kind: "cut", facts: { segmentId: "LUS-WB-02", segment: { fibres: 288 }, km: 7.05, road: "Lusail Expressway", manhole: { manhole: "MH-LUS-118" }, permit: { id: "DP-26-4644", holder: "Lusail Infra Contractors" }, trenchM: 8 } },
  cutNoPermit: { kind: "cut", facts: { segmentId: "KH-RL-01", segment: { fibres: 96 }, km: 14, road: null, manhole: null, permit: null, trenchM: 6 } },
  dig: { kind: "dig", facts: { segmentId: "WB-MS-01", segment: { fibres: 144 }, km: 2.6, road: "Corniche", manhole: { manhole: "MH-WB-33" }, permit: { id: "DP-26-1001", holder: "Ashghal roads" }, trenchM: 7 } },
  digNoPermit: { kind: "dig", facts: { segmentId: "WB-MS-01", segment: { fibres: 144 }, km: 2.6, road: null, manhole: { manhole: "MH-WB-33" }, permit: null, trenchM: 7 } },
};
const ashghal = () => Object.fromEntries(Object.entries(ROOMS).map(([key, room]) => [key, W.ashghalRequest(room)]));

// ---------- the NOC missions: their requests to partners' agents and their tasks for people ----------
const GROUP = { title: "Fibre cut on LUS-WB-02", compression: "42 alarms → 1 root cause", noiseRemovedPct: 97, reasoning: "LOS on every fibre of the cable at once.", confidence: 0.96, sources: "RFTS, OTDR", count: 42, firstAt: "2026-11-23T12:24:00.000Z", target: "LUS-WB-02", type: "cable" };
const circuit = (id, client, criticality, state = "down") => ({ id, client, criticality, state, contact: `c_test_${id}` });
const CUT = {
  group: GROUP,
  kind: "cut",
  cable: { id: "LUS-WB-02", name: "Lusail–West Bay trunk", fibres: 288 },
  closure: null,
  site: null,
  cell: null,
  km: 7.05,
  near: { id: "SC-LUS-07", manhole: "MH-LUS-118", km: 7.1 },
  circuits: [circuit("UGN-MOI-P01", "UGN", "critical"), circuit("HMC-LUS-HC", "HMC", "critical", "rerouted"), circuit("ASH-ITS-2", "Ashghal", "critical"), circuit("QE-RL-01", "QatarEnergy", "critical"), circuit("MOI-CCTV-9", "MOI", "critical"), circuit("VFQ-LUS-06", "Vodafone", "high")],
  mi: null,
  service: null,
  permit: { id: "DP-26-4644", holder: "Lusail Infra Contractors", km: 7 },
  clients: [],
  operators: [],
};
const CUT_BARE = { ...CUT, km: null, near: null, permit: null, circuits: [circuit("VFQ-LUS-06", "Vodafone", "high")] };
const DEGRADE = { ...CUT, group: { ...GROUP, title: "Loss rising on WB-MS-01", target: "WB-MS-01" }, kind: "degrade", cable: { id: "WB-MS-01", name: "West Bay–Msheireb core", fibres: 144 }, km: 2.6, near: { id: "SC-WB-12", manhole: "MH-WB-33", km: 2.62 }, permit: null, circuits: [] };
const WATER = { ...DEGRADE, group: { ...GROUP, title: "Water in SC-WB-12", target: "SC-WB-12", type: "closure" }, kind: "water", closure: { id: "SC-WB-12", manhole: "MH-WB-33", km: 2.62 }, incident: { id: "NI-W1", target: "SC-WB-12" } };
const WATER_BARE = { ...WATER, closure: null, km: null, near: null, incident: { id: "NI-W2", target: "SC-AS-07" } };
const DIG = { ...DEGRADE, group: { ...GROUP, title: "Excavation near WB-MS-01", target: "WB-MS-01" }, kind: "dig", permit: { id: "DP-26-1001", holder: "Ashghal roads", km: 2.5 } };
const DIG_BARE = { ...DIG, km: null, near: null, permit: null };
const POWER = { ...CUT, group: { ...GROUP, title: "Lusail CO on batteries", type: "DC power plant", target: "CO-LS" }, kind: "power", cable: null, km: null, near: null, site: { id: "CO-LS", name: "Lusail CO" }, circuits: [], permit: null };
const FLAP = { ...CUT, group: { ...GROUP, title: "gNB GNB-LUS-031 flapping", type: "5G site", target: "GNB-LUS-031", count: 12, firstAt: "2026-11-23T11:02:00.000Z" }, kind: "flap", cable: null, km: null, near: null, permit: null, circuits: [], cell: { id: "GNB-LUS-031", operator: "Ooredoo", cluster: "Lusail Marina", partner: "ooredoo-noc" } };
const FLAP_ONCE = { ...FLAP, group: { ...FLAP.group, count: 1 } };
const plant = (kind, title, reasoning) => ({ ...POWER, group: { ...GROUP, title, reasoning, type: "cooling plant", target: "CO-LS" }, kind });
const HALL = plant("hall", "Lusail CO equipment hall warming", "Two CRAC units tripped; the hall is 2 °C up in 20 minutes.");
const DOOR = plant("door", "Lusail CO hall door held open", "The hall door has been open for 25 minutes during an escorted visit.");
const BATTERY = plant("battery", "Weak battery cell at Lusail CO", "String 2 cell 14 reads 1.9 V against 2.2 V for the others.");
const RECTIFIER = plant("rectifier", "Rectifier fan at Lusail CO", "Module R4's fan runs at 30% and the module is 9 °C warmer.");
const HUMIDITY = { ...WATER, group: { ...GROUP, title: "Humidity rising in SC-WB-12", reasoning: "The closure's sensor reads 88% after rain.", type: "closure", target: "SC-WB-12" }, kind: "humidity" };
const HUMIDITY_BARE = { ...HUMIDITY, group: { ...HUMIDITY.group, target: "SC-AS-07" }, closure: null };
const PREVENT = {
  at: "2026-11-23T08:00:00.000Z",
  kind: "degrade",
  cable: { id: "WB-MS-01", name: "West Bay–Msheireb core", fromName: "West Bay CO", toName: "Msheireb CO", tier: "trunk", fibres: 144, ring: "Doha core ring", result: "Loss rising", deltaDb: 2.8 },
  km: 2.6,
  lossDb: 2.8,
  cause: "a stressed splice",
  near: { id: "SC-WB-12", manhole: "MH-WB-33", distanceM: 40 },
  nearClosure: true,
  permits: [
    { id: "DP-26-1001", holder: "Ashghal roads", distanceM: 120 },
    { id: "DP-26-1002", holder: "Kahramaa", distanceM: 310 },
  ],
  circuits: [
    { id: "A-1", state: "unprotected" },
    { id: "B-1", state: "protected" },
  ],
  unprotected: 1,
  protected: 1,
  monthlyAtRiskQar: 85000,
  clients: [],
  window: { window: "Thu 26 Nov 01:00–04:00" },
  quote: { joints: 12, text: "Call-out QAR 4,500 + 12 fibre joints × QAR 650 = QAR 7,800 + Closure re-entry kit QAR 950", total: 13250 },
  incident: null,
};
const PREVENT_DUCT = { ...PREVENT, near: { id: "SC-WB-12", manhole: "MH-WB-33", distanceM: 240 }, nearClosure: false, permits: [], quote: { joints: 12, text: "Call-out QAR 4,500 + 12 fibre joints × QAR 650 = QAR 7,800 + Excavation 6 m × QAR 1,200 = QAR 7,200 + Duct repair QAR 1,600", total: 21100 } };
const PREVENT_WATER = { ...PREVENT, kind: "water", km: null, near: null, nearClosure: false, permits: [], window: null, quote: { joints: 12, text: "Call-out QAR 4,500 + 12 fibre joints × QAR 650 = QAR 7,800 + Pump out the manhole QAR 900 + Closure reseal kit QAR 1,850", total: 15050 } };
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
// A mission's requests to partners (the partner, what the answer is kept as, the request) and tasks (to, title, message).
const partnerSteps = (scenario) => scenario.steps.filter((s) => s.type === "partner").map((s) => [s.partner, s.capture, s.message]);
const humanSteps = (scenario) => scenario.steps.filter((s) => s.type === "human").map((s) => [s.to, s.title, s.message]);
const partners = () => ({
  cut: partnerSteps(P.triageScenario(CUT)),
  cutBare: partnerSteps(P.triageScenario(CUT_BARE)),
  degrade: partnerSteps(P.triageScenario(DEGRADE)),
  water: partnerSteps(P.triageScenario(WATER)),
  waterBare: partnerSteps(P.triageScenario(WATER_BARE)),
  dig: partnerSteps(P.triageScenario(DIG)),
  digBare: partnerSteps(P.triageScenario(DIG_BARE)),
  power: partnerSteps(P.triageScenario(POWER)),
  flap: partnerSteps(P.triageScenario(FLAP)),
  flapOnce: partnerSteps(P.triageScenario(FLAP_ONCE)),
  prevent: partnerSteps(P.preventScenario(PREVENT)),
  preventDuct: partnerSteps(P.preventScenario(PREVENT_DUCT)),
  preventWater: partnerSteps(P.preventScenario(PREVENT_WATER)),
});
const tasks = () => ({
  hall: humanSteps(P.triageScenario(HALL)),
  door: humanSteps(P.triageScenario(DOOR)),
  battery: humanSteps(P.triageScenario(BATTERY)),
  rectifier: humanSteps(P.triageScenario(RECTIFIER)),
  humidity: humanSteps(P.triageScenario(HUMIDITY)),
  humidityBare: humanSteps(P.triageScenario(HUMIDITY_BARE)),
  conflict: humanSteps(P.conflictScenario(CONFLICT)),
});

// Frozen from the code before the templates (the same inputs, the code's own words).
const EXPECTED = {
  alarms: {
    started: "Contoso Fibre NOC · ALM-000000 received at 14:05. Yousef, our Operations Agent, started the runbook “Fibre cut on a trunk cable” (mission WF-3A1B2C). Updates follow.",
    calling: "Contoso Fibre NOC · ALM-000000 received at 14:05. Yousef, our Operations Agent, started the runbook “Power failure at a central office” (mission WF-3A1B2C); Karim is calling Rajesh Menon now. Updates follow.",
    unknownCallee: "Contoso Fibre NOC · ALM-000000 received at 14:05. Yousef, our Operations Agent, started the runbook “Unknown contact” (mission WF-3A1B2C). Updates follow.",
    joined: "Contoso Fibre NOC · ALM-000000: already in hand. Yousef is running “Fibre cut on a trunk cable” (mission WF-7D4E21, started at 13:52).",
    held: "Contoso Fibre NOC · ALM-000000 received at 14:05: a person is picking it up now.",
  },
  ashghal: {
    cut: "Emergency excavation permit request from QNBN: a fibre cut on our 288-fibre cable LUS-WB-02 at 7.05 km (Lusail Expressway), near MH-LUS-118. We need to excavate about 8 m, with traffic management on the lane, to repair it now. Your permit DP-26-4644 (Lusail Infra Contractors) is active at the break: please issue a stop-work notice to the contractor.",
    cutNoPermit: "Emergency excavation permit request from QNBN: a fibre cut on our 96-fibre cable KH-RL-01 at 14 km, near our manhole. We need to excavate about 6 m, with traffic management on the lane, to repair it now. No dig permit is on file at the break.",
    dig: "Stop-work request from QNBN: an excavator is digging 3 m from our fibre cable WB-MS-01 at 2.6 km (Corniche), near MH-WB-33. Your permit DP-26-1001 (Ashghal roads) is active there. Please issue a stop-work notice to the contractor now.",
    digNoPermit: "Stop-work request from QNBN: an excavator is digging 3 m from our fibre cable WB-MS-01 at 2.6 km, near MH-WB-33. No dig permit is on file there. Please issue a stop-work notice to the contractor now.",
  },
  partners: {
    cut: [
      [
        "gulf-fiberworks",
        "Crew ETA",
        "QNBN cable LUS-WB-02 (Lusail–West Bay trunk, 288 fibres) is cut at 7.05 km, near MH-LUS-118. Dispatch your nearest splicing crew with a fusion splicer and an OTDR. Splice the critical fibres first (UGN-MOI-P01 for UGN, HMC-LUS-HC for HMC, ASH-ITS-2 for Ashghal, QE-RL-01 for QatarEnergy), then the rest. Confirm the crew, the ETA and the work order.",
      ],
      [
        "ashghal-permits",
        "Emergency permit",
        "QNBN cable LUS-WB-02 is cut at 7.05 km, near MH-LUS-118, where Lusail Infra Contractors works under permit DP-26-4644. Our splicing crew needs to excavate around the break now: please confirm the permit holder working there and issue an emergency excavation permit with its reference.",
      ],
    ],
    cutBare: [
      [
        "gulf-fiberworks",
        "Crew ETA",
        "QNBN cable LUS-WB-02 (Lusail–West Bay trunk, 288 fibres) is cut. Dispatch your nearest splicing crew with a fusion splicer and an OTDR. Splice the critical fibres first, then the rest. Confirm the crew, the ETA and the work order.",
      ],
      [
        "ashghal-permits",
        "Emergency permit",
        "QNBN cable LUS-WB-02 is cut. Our splicing crew needs to excavate around the break now: please confirm the permit holder working there and issue an emergency excavation permit with its reference.",
      ],
    ],
    degrade: [
      [
        "gulf-fiberworks",
        "Splicing slot",
        "QNBN cable WB-MS-01 is losing light at 2.60 km, near MH-WB-33. Book a splicing crew for the next 00:00–05:00 window to re-splice the stressed fibres, with an OTDR test both ways. Confirm the slot and the work order.",
      ],
    ],
    water: [
      [
        "gulf-fiberworks",
        "Splicing slot",
        "QNBN cable WB-MS-01 is taking water in splice closure SC-WB-12 at 2.60 km, near MH-WB-33. Book a splicing crew for the next 00:00–05:00 window to pump out the manhole, re-splice the wet fibres and reseal the closure, with an OTDR test both ways. Confirm the slot and the work order.",
      ],
    ],
    waterBare: [
      [
        "gulf-fiberworks",
        "Splicing slot",
        "QNBN cable WB-MS-01 is taking water in splice closure SC-AS-07. Book a splicing crew for the next 00:00–05:00 window to pump out the manhole, re-splice the wet fibres and reseal the closure, with an OTDR test both ways. Confirm the slot and the work order.",
      ],
    ],
    dig: [
      [
        "ashghal-permits",
        "Ashghal stop-work",
        "Mechanical excavation is going on 3 m from QNBN trunk cable WB-MS-01 at 2.60 km, near MH-WB-33, near the works of Ashghal roads (permit DP-26-1001). Please issue a stop-work notice to whoever is digging and confirm who it is.",
      ],
      [
        "gulf-fiberworks",
        "Crew on standby",
        "Excavation next to QNBN trunk WB-MS-01 at 2.60 km, near MH-WB-33: Ashghal is stopping the works. Keep a splicing crew on standby near the site in case the cable is damaged, and confirm the crew and the ETA if called.",
      ],
    ],
    digBare: [
      [
        "ashghal-permits",
        "Ashghal stop-work",
        "Mechanical excavation is going on 3 m from QNBN trunk cable WB-MS-01 and no dig permit is on file there. Please issue a stop-work notice to whoever is digging and confirm who it is.",
      ],
      [
        "gulf-fiberworks",
        "Crew on standby",
        "Excavation next to QNBN trunk WB-MS-01: Ashghal is stopping the works. Keep a splicing crew on standby near the site in case the cable is damaged, and confirm the crew and the ETA if called.",
      ],
    ],
    power: [
      [
        "kahramaa-grid",
        "Kahramaa restoration",
        "QNBN's Lusail CO lost its 11 kV mains feed. When will the supply be restored, and is any planned work on that feeder?",
      ],
    ],
    flap: [
      [
        "ooredoo-noc",
        "Operator reply",
        "gNB GNB-LUS-031 (Lusail Marina) keeps losing its NG link (12 events since 14:02), while QNBN's RFTS sees its backhaul fibre clean. Please check the radio and the transport card at the site; no QNBN fault is open.",
      ],
    ],
    flapOnce: [
      [
        "ooredoo-noc",
        "Operator reply",
        "gNB GNB-LUS-031 (Lusail Marina) keeps losing its NG link (1 event since 14:02), while QNBN's RFTS sees its backhaul fibre clean. Please check the radio and the transport card at the site; no QNBN fault is open.",
      ],
    ],
    prevent: [
      [
        "ashghal-permits",
        "Ashghal permit",
        "QNBN needs to work at splice closure SC-WB-12 in manhole MH-WB-33 on cable WB-MS-01 (West Bay–Msheireb core) at 2.60 km during Thu 26 Nov 01:00–04:00: re-splice the 12 high-loss fibres in the closure. Permits on file nearby: DP-26-1001 (Ashghal roads, 120 m), DP-26-1002 (Kahramaa, 310 m). Which excavation permits are active there, and do we need a road-opening permit or a lane closure? Please confirm or issue it with its reference.",
      ],
      [
        "gulf-fiberworks",
        "Crew booking",
        "Book a splicing crew for Thu 26 Nov 01:00–04:00 at splice closure SC-WB-12 in manhole MH-WB-33 (cable WB-MS-01): re-splice the 12 high-loss fibres in the closure, then an OTDR test both ways. Ashghal: {Ashghal permit}. Confirm the crew, the work order and your price at the framework rates (Call-out QAR 4,500 + 12 fibre joints × QAR 650 = QAR 7,800 + Closure re-entry kit QAR 950).",
      ],
    ],
    preventDuct: [
      [
        "ashghal-permits",
        "Ashghal permit",
        "QNBN needs to work at the duct at 2.60 km (240 m from MH-WB-33) on cable WB-MS-01 (West Bay–Msheireb core) at 2.60 km during Thu 26 Nov 01:00–04:00: open the duct, free the crushed section and re-splice the 12 fibres. Which excavation permits are active there, and do we need a road-opening permit or a lane closure? Please confirm or issue it with its reference.",
      ],
      [
        "gulf-fiberworks",
        "Crew booking",
        "Book a splicing crew for Thu 26 Nov 01:00–04:00 at the duct at 2.60 km (240 m from MH-WB-33) (cable WB-MS-01): open the duct, free the crushed section and re-splice the 12 fibres, then an OTDR test both ways. Ashghal: {Ashghal permit}. Confirm the crew, the work order and your price at the framework rates (Call-out QAR 4,500 + 12 fibre joints × QAR 650 = QAR 7,800 + Excavation 6 m × QAR 1,200 = QAR 7,200 + Duct repair QAR 1,600).",
      ],
    ],
    preventWater: [
      [
        "ashghal-permits",
        "Ashghal permit",
        "QNBN needs to work at the duct on cable WB-MS-01 (West Bay–Msheireb core) during the next 00:00–05:00 window: pump out the manhole, re-splice the 12 wet fibres and reseal the closure. Which excavation permits are active there, and do we need a road-opening permit or a lane closure? Please confirm or issue it with its reference.",
      ],
      [
        "gulf-fiberworks",
        "Crew booking",
        "Book a splicing crew for the next 00:00–05:00 window at the duct (cable WB-MS-01): pump out the manhole, re-splice the 12 wet fibres and reseal the closure, then an OTDR test both ways. Ashghal: {Ashghal permit}. Confirm the crew, the work order and your price at the framework rates (Call-out QAR 4,500 + 12 fibre joints × QAR 650 = QAR 7,800 + Pump out the manhole QAR 900 + Closure reseal kit QAR 1,850).",
      ],
    ],
  },
  tasks: {
    hall: [
      [
        "c_co_facilities",
        "Check the CRAC units in the equipment hall at Lusail CO and put the standby unit on duty",
        "Lusail CO equipment hall warming: Two CRAC units tripped; the hall is 2 °C up in 20 minutes.",
      ],
    ],
    door: [
      [
        "c_co_facilities",
        "Check the hall door at Lusail CO and close the escorted visit properly",
        "Lusail CO hall door held open: The hall door has been open for 25 minutes during an escorted visit.",
      ],
    ],
    battery: [
      [
        "c_co_facilities",
        "Check the weak battery cell at Lusail CO and plan its replacement",
        "Weak battery cell at Lusail CO: String 2 cell 14 reads 1.9 V against 2.2 V for the others.",
      ],
    ],
    rectifier: [
      [
        "c_co_facilities",
        "Check the rectifier module with the low fan at Lusail CO and plan the swap",
        "Rectifier fan at Lusail CO: Module R4's fan runs at 30% and the module is 9 °C warmer.",
      ],
    ],
    humidity: [
      [
        "c_duty_engineer",
        "Check splice closure SC-WB-12 in MH-WB-33 for water",
        "Humidity rising in SC-WB-12: The closure's sensor reads 88% after rain. Open the manhole, check the closure's seal and the humidity, and report what you find.",
      ],
    ],
    humidityBare: [
      [
        "c_duty_engineer",
        "Check splice closure SC-AS-07 in its manhole for water",
        "Humidity rising in SC-WB-12: The closure's sensor reads 88% after rain. Open the manhole, check the closure's seal and the humidity, and report what you find.",
      ],
    ],
    conflict: [
      [
        "c_test_owner",
        "Agree the new window for CR-1001: Sun 6 Dec 01:00–03:00",
        "DWDM firmware Doha core ring (Transmission engineering (core & DWDM)) is in conflict: Both paths of UGN-MOI-P01 on one night. Yousef proposes to move it from Thu 26 Nov 01:00–03:00 to Sun 6 Dec 01:00–03:00 (10 working days' notice to the clients). Mark it done if your team can take the new window, or say why it can't.",
      ],
      [
        "c_test_owner2",
        "Agree the new window for CR-1002: Fri 27 Nov 02:00–04:00",
        "GPON OLT upgrade Lusail CO (Access network engineering (GPON)) is in conflict: Both paths of UGN-MOI-P01 on one night. Yousef proposes to move it from Thu 26 Nov 02:00–04:00 to Fri 27 Nov 02:00–04:00 (1 working day' notice to the clients). Mark it done if your team can take the new window, or say why it can't.",
      ],
      [
        "c_test_owner3",
        "Keep PW-2310 and agree that CR-1001 and CR-1002 moves",
        "PW-2310 (Fibre maintenance) keeps its window; CR-1001 to Sun 6 Dec 01:00–03:00 and CR-1002 to Fri 27 Nov 02:00–04:00 to clear the conflict: Both paths of UGN-MOI-P01 on one night. Mark it done to agree.",
      ],
    ],
  },
};

test("Admin › Messages: a card for each, read by Global Administrators only, with an example for every placeholder", () => {
  const telecom = settings.view({ admin: true, edition: "telecom" }).groups.filter((g) => GROUPS.includes(g.id));
  assert.deepEqual(telecom.map((g) => g.id).sort(), [...GROUPS].sort());
  assert.ok(telecom.every((g) => g.area === "Messages" && g.applies));
  const applies = (edition) => settings.view({ admin: true, edition }).groups.filter((g) => GROUPS.includes(g.id) && g.applies).map((g) => g.id);
  assert.deepEqual(applies("banking"), ["messages.alarms"], "every edition that runs alarm runbooks words their acknowledgement; the NOC's fold away");
  assert.deepEqual(applies("hospitality"), [], "the hotel runs no alarm runbooks");
  assert.equal(settings.view({ admin: false }).groups.some((g) => GROUPS.includes(g.id)), false, "only the server and Global Administrators read the wording");
  for (const g of telecom) for (const f of g.fields) for (const p of f.placeholders) assert.ok(f.sample[p] != null && f.placeholderHelp[p], `${g.id}.${f.key}: an example and an explanation for {{${p}}}`);
});

test("until an administrator saves, every message says exactly what the code always wrote", async () => {
  assert.deepEqual(await alarms(), EXPECTED.alarms);
  assert.deepEqual(ashghal(), EXPECTED.ashghal);
  assert.deepEqual(partners(), EXPECTED.partners);
  assert.deepEqual(tasks(), EXPECTED.tasks);
});

test("a saved template reaches the next message; back to the defaults, the code's words return", async () => {
  await settings.save("messages.alarms", { started: "{{severity}} alarm {{id}} at {{org}}: {{agent}} ({{agentTitle}}) runs “{{runbook}}”, mission {{mission}}.", joined: "{{id}} joins mission {{mission}}, running since {{since}}.", held: "{{org}}: {{id}} waits for a person." }, { name: "Admin" });
  assert.equal(await reply(RUNBOOK.id, { text: "MINOR alarm · humidity rising in SC-WB-12" }), "Minor alarm ALM-000000 at Contoso Fibre: Yousef (Operations Agent) runs “Fibre cut on a trunk cable”, mission WF-3A1B2C.");
  assert.equal(await reply(CALLING.id), EXPECTED.alarms.calling, "a template left alone keeps the code's words");
  assert.equal(await reply(RUNBOOK.id, { as: "join" }), "ALM-000000 joins mission WF-7D4E21, running since 13:52.");
  assert.equal(await reply(RUNBOOK.id, { as: "hold" }), "Contoso Fibre: ALM-000000 waits for a person.");

  await settings.save("messages.ashghal", { excavation: "Permit please for {{cable}} at {{km}} km{{road}}, near {{manhole}}: {{trench}} m. {{holder}} holds {{permit}}.\nThank you.", stopWorkNoPermit: "Stop the digging at {{km}} km{{road}} on {{cable}} ({{manhole}})." });
  assert.equal(W.ashghalRequest(ROOMS.cut), "Permit please for LUS-WB-02 at 7.05 km (Lusail Expressway), near MH-LUS-118: 8 m. Lusail Infra Contractors holds DP-26-4644. Thank you.", "one line: a line break becomes a space");
  assert.equal(W.ashghalRequest(ROOMS.digNoPermit), "Stop the digging at 2.6 km on WB-MS-01 (MH-WB-33).");
  assert.equal(W.ashghalRequest(ROOMS.cutNoPermit), EXPECTED.ashghal.cutNoPermit);

  await settings.save("messages.partners", { dispatchCrew: "{agent} for QNBN: a crew to {{cable}}{{atKm}}{{nearManhole}}, critical first{{critical}}.", mains: "When will {{site}} be back on the mains?", bookRepair: "A crew for {{window}} at {{place}}, {{total}} at the framework rates." });
  assert.deepEqual(partnerSteps(P.triageScenario(CUT)), [["gulf-fiberworks", "Crew ETA", "{agent} for QNBN: a crew to LUS-WB-02 at 7.05 km, near MH-LUS-118, critical first (UGN-MOI-P01 for UGN, HMC-LUS-HC for HMC, ASH-ITS-2 for Ashghal, QE-RL-01 for QatarEnergy)."], EXPECTED.partners.cut[1]], "the mission still fills {agent} in when it sends it");
  assert.equal(partnerSteps(P.triageScenario(POWER))[0][2], "When will Lusail CO be back on the mains?");
  assert.equal(partnerSteps(P.preventScenario(PREVENT))[1][2], "A crew for Thu 26 Nov 01:00–04:00 at splice closure SC-WB-12 in manhole MH-WB-33, QAR 13,250 at the framework rates.");

  await settings.save("messages.noc.tasks", { hallTitle: "CRAC check at {{site}}", plantMessage: "{{reasoning}}\nRoot cause: {{title}}", keepTitle: "{{id}} keeps its window while {{moving}} move" });
  assert.deepEqual(humanSteps(P.triageScenario(HALL)), [["c_co_facilities", "CRAC check at Lusail CO", "Two CRAC units tripped; the hall is 2 °C up in 20 minutes. Root cause: Lusail CO equipment hall warming"]]);
  assert.deepEqual(humanSteps(P.triageScenario(DOOR))[0].slice(1), [EXPECTED.tasks.door[0][1], "The hall door has been open for 25 minutes during an escorted visit. Root cause: Lusail CO hall door held open"]);
  assert.equal(humanSteps(P.conflictScenario(CONFLICT))[2][1], "PW-2310 keeps its window while CR-1001 and CR-1002 move");

  for (const id of GROUPS) await settings.reset(id);
  assert.deepEqual(await alarms(), EXPECTED.alarms);
  assert.deepEqual(ashghal(), EXPECTED.ashghal);
  assert.deepEqual(partners(), EXPECTED.partners);
  assert.deepEqual(tasks(), EXPECTED.tasks);
});

test("a template may use only the placeholders its message fills in, and keeps what the message needs", async () => {
  await assert.rejects(settings.save("messages.alarms", { held: "{{id}} is in mission {{mission}}" }), /Left for a person: unknown placeholder \{\{mission\}\}/);
  await assert.rejects(settings.save("messages.alarms", { started: "{{caller}} is calling you" }), /Runbook started: unknown placeholder \{\{caller\}\}/);
  await assert.rejects(settings.save("messages.ashghal", { excavationNoPermit: "Permit {{permit}} please" }), /no dig permit on file: unknown placeholder \{\{permit\}\}/);
  await assert.rejects(settings.save("messages.ashghal", { stopWork: "Stop the works within {{trench}} m" }), /Digging next to a cable: stop-work notice: unknown placeholder \{\{trench\}\}/);
  await assert.rejects(settings.save("messages.partners", { mains: "{{cable}} lost its feed" }), /\(Kahramaa\): unknown placeholder \{\{cable\}\}/);
  await assert.rejects(settings.save("messages.partners", { emergencyPermitNone: "Ask {{holder}}" }), /unknown placeholder \{\{holder\}\}/);
  await assert.rejects(settings.save("messages.noc.tasks", { keepTitle: "Keep {{id}} until {{to}}" }), /the task for their change owner: unknown placeholder \{\{to\}\}/);
  await assert.rejects(settings.save("messages.noc.tasks", { hallTitle: "  " }), /Equipment hall warming: the task: required/);
  assert.deepEqual(await alarms(), EXPECTED.alarms, "nothing of a refused save is kept");
  assert.deepEqual(ashghal(), EXPECTED.ashghal);
  assert.deepEqual(partners(), EXPECTED.partners);
  assert.deepEqual(tasks(), EXPECTED.tasks);
});
