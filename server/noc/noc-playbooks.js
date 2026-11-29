// The NOC's playbooks: the work the duty NOC manager hands to the AI workforce from the NOC's own screens. Each builds a
// mission from the live facts of what it is given (a root cause on the alarm console, a degrading cable, a conflict on the
// change calendar); the workforce foundation (server/noc/workforce.js) checks it and starts it as a real mission:
// - noc.triage: Yousef confirms the root cause and opens the tickets, Karim dispatches the crew (Gulf FiberWorks over
//   A2A), Basel asks Ashghal for an emergency permit when a cable is cut, Rania tells the affected clients and the duty
//   NOC manager is told;
// - noc.prevent: Aya confirms the trend, Basel checks the permits with Ashghal, Ziad books Gulf FiberWorks on a purchase
//   order within his limit, the duty NOC manager approves the planned works, Rania tells the clients and the case goes
//   into Dynamics 365;
// - noc.resolve-conflict: Yousef weighs the conflict and proposes the windows, the change owners agree, the duty NOC
//   manager approves, the works move on the change calendar (its own reschedule: server/noc/changes.js follows the
//   mission), Rania tells the clients and Dynamics 365 records it.
// The scenarios come from pure functions of the facts (the tests check them with the Designer's checkScenario). The
// specialists are named by their refs (aya, basel, ziad, rania) and people by the pack's contact keys (c_…): both are
// mapped to this copy's keys when the mission starts (ctx.agentKey and ctx.contactKey when the foundation gives them).
import { NETWORK, networkTwin } from "../network-twin.js";
import { qnbn } from "../qnbn.js";
import { CLIENTS, DAY, H, dohaDay, dohaMidnight } from "../qnbn-data.js";
import { TELECOM } from "../industry-telecom.js";
import { alarmView } from "./alarm-storm.js";
import { cablesView, locateBreak } from "./otdr.js";
import { changeCalendar, dohaDate, dohaTime, freezeApplies, freezesBetween, windowLabel } from "./changes.js";
import { defineMessages, line, templates } from "../message-wording.js";
import { fill } from "../settings.js";

const SEGMENT = new Map(NETWORK.segments.map((s) => [s.id, s]));
const SITE = new Map(NETWORK.sites.map((s) => [s.id, s]));
const CLOSURE = new Map(NETWORK.closures.map((c) => [c.id, c]));
const CELL = new Map(NETWORK.cells.map((c) => [c.id, c]));
const CIRCUIT = new Map(NETWORK.circuits.map((c) => [c.id, c]));
const CLIENT = new Map(CLIENTS.map((c) => [c.id, c]));
const CLIENT_OF_CONTACT = new Map(CLIENTS.filter((c) => c.contact).map((c) => [c.contact, c]));
const PACK = new Map(TELECOM.contacts.map((c) => [c.key, c]));
const RANK = { critical: 0, high: 1, standard: 2 };
const clip = (text, max) => {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const plural = (n, word, many = `${word}s`) => `${Number(n).toLocaleString("en-US")} ${n === 1 ? word : many}`;
const qar = (n) => `QAR ${Math.round(Number(n) || 0).toLocaleString("en-US")}`;
const fail = (status, message) => Object.assign(new Error(message), { status });
const listText = (parts) => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`);
const firstName = (name) => String(name ?? "").replace(/^(Eng\.|Dr\.)\s+/, "").split(" ")[0];
const km = (v) => (Number.isFinite(v) ? Number(v).toFixed(2) : "?");
const pct = (v) => `${Math.round((Number(v) || 0) * 100)}%`;
const shortClient = (circuit) => CLIENT_OF_CONTACT.get(circuit.contact)?.short ?? circuit.client;
const shortOf = (name) => CLIENTS.find((c) => c.name === name)?.short ?? name;
const ISO = (ms) => new Date(ms).toISOString();

// ---------- what the missions' emails say (Admin › Messages) ----------
const MISSION_NOTE = "{recipient} and {agent} in single braces, and the answers such as {Crew ETA}, are filled in when the mission sends the email.";
const TRIAGE_VARS = {
  title: ["The root cause", "Fibre cut on LUS-WB-02"],
  cable: ["The cable", "LUS-WB-02"],
  cableName: ["The cable's name", "Lusail–West Bay trunk"],
  atKm: ["Where on the cable, “ at 7.05 km” (nothing when it is not located)", " at 7.05 km"],
  site: ["The central office", "Lusail CO"],
  client: ["The client", "Vodafone"],
};
const pick = (vars, ...names) => Object.fromEntries(names.map((name) => [name, vars[name]]));
export const triageMessages = defineMessages({
  id: "messages.noc.triage",
  title: "NOC triage: the mission's emails",
  description: `What the triage mission emails: the power contractor when a central office is on batteries, the affected clients (a cut, a site on batteries, a degrading cable) and the duty NOC manager. ${MISSION_NOTE}`,
  editions: ["telecom"],
  fields: [
    ...templates({ ...pick(TRIAGE_VARS, "title", "cable", "cableName", "atKm", "client"), circuits: ["What happened to each of the client's circuits", "VFQ-LUS-06 is down; VFQ-LUS-07 runs on its diverse route"] }, [
      { key: "cutSubject", label: "Fibre cut, to the clients: subject", required: true, max: 120, default: "Fibre cut on {{cable}}: your circuits and our ETA" },
      { key: "cutMessage", label: "Fibre cut, to the clients", required: true, max: 1500, default: "Dear {recipient},\n\nQNBN's remote fibre test system detected a cut on cable {{cable}} ({{cableName}}){{atKm}}. Your circuits: {{circuits}}.\n\nOur splicing crew: {Crew ETA}\nExcavation permit: {Emergency permit}\n\nWe restore the critical circuits first and will update you every 30 minutes until your service is back.\n\n{agent}, QNBN Major Incident Communications" },
    ]),
    ...templates(pick(TRIAGE_VARS, "title", "site", "client"), [
      { key: "powerSubject", label: "Site on batteries, to the clients: subject", required: true, max: 120, default: "{{site}}: your colocated equipment on battery" },
      { key: "powerMessage", label: "Site on batteries, to the clients", required: true, max: 1500, default: "Dear {recipient},\n\nThe mains supply at QNBN's {{site}} failed and the site runs on its batteries. Your racks there are powered from the -48 V plant.\n\nGenerator: Gulf MEP Services is on the way with a portable generator.\nMains: {Kahramaa restoration}\n\nWe will update you every 30 minutes until the site is back on the mains.\n\n{agent}, QNBN Major Incident Communications" },
    ]),
    ...templates(pick(TRIAGE_VARS, "title", "site"), [
      { key: "contractorSubject", label: "Site on batteries, to the power contractor: subject", required: true, max: 120, default: "Urgent: portable generator to {{site}}" },
      { key: "contractorMessage", label: "Site on batteries, to the power contractor", required: true, max: 1500, default: "Dear {recipient},\n\n{{site}} is on batteries: the mains failed and generator G1 did not start. Please send an engineer with a portable generator now, and tell us the ETA.\n\n{agent}, QNBN Field Dispatch" },
    ]),
    ...templates({ ...pick(TRIAGE_VARS, "title", "cable", "cableName", "atKm", "client"), circuits: ["The client's circuits on the cable", "A-1, A-2, A-3 and A-4"] }, [
      { key: "degradeSubject", label: "Cable degrading, to the clients: subject", required: true, max: 120, default: "Preventive repair on cable {{cable}}: no impact now" },
      { key: "degradeMessage", label: "Cable degrading, to the clients", required: true, max: 1500, default: "Dear {recipient},\n\nQNBN's fibre monitoring sees the loss rising on cable {{cable}}{{atKm}}, which carries {{circuits}}. Your service is not affected. We are booking a preventive repair in the 00:00–05:00 window ({Splicing slot}) and will send you the planned-works notice with the exact window.\n\n{agent}, QNBN Major Incident Communications" },
    ]),
    ...templates({ ...pick(TRIAGE_VARS, "title", "cable", "cableName", "atKm", "site"), details: ["What the triage did, a line each: the root cause, the tickets, the crew and the clients told", "42 alarms → 1 root cause (97% noise removed)"] }, [
      { key: "managerSubject", label: "To the duty NOC manager: subject", required: true, max: 120, default: "Triaged: {{title}}" },
      { key: "managerMessage", label: "To the duty NOC manager", required: true, max: 1500, default: "Dear {recipient},\n\n{{details}}\n\n{agent}, NOC Incident Agent" },
    ]),
  ],
});
const NOTICE_VARS = {
  cable: ["The cable", "WB-MS-01"],
  cableName: ["The cable's name", "West Bay–Msheireb core"],
  window: ["The works' window", "Thu 26 Nov 01:00–04:00"],
  client: ["The client", "Client A"],
  circuits: ["The client's circuits on it", "A-1 and A-2"],
  down: ["The ones without a diverse route", "A-1"],
};
const MOVED_VARS = {
  id: ["The works moved", "CR-1001"],
  type: ["What the works are", "DWDM firmware"],
  where: ["Where", "Doha core ring"],
  from: ["The window it leaves", "Thu 26 Nov 01:00–03:00"],
  to: ["Its new window", "Sun 6 Dec 01:00–03:00"],
  client: ["The client", "Client A"],
  circuits: ["The client's circuits on the works", "A-1 and A-2"],
};
export const worksMessages = defineMessages({
  id: "messages.noc.works",
  title: "NOC planned works: the missions' emails",
  description: `What the clients are told when a mission books a preventive repair before a degrading cable breaks, or moves planned works out of a conflict on the change calendar. ${MISSION_NOTE}`,
  editions: ["telecom"],
  fields: [
    ...templates({ ...NOTICE_VARS, interruption: ["What the client should expect: one of the two lines below", "A-1 may see up to 15 minutes' interruption"] }, [
      { key: "preventSubject", label: "Preventive repair: subject", required: true, max: 120, default: "Planned works notice: preventive repair on {{cable}}, {{window}}" },
      { key: "preventMessage", label: "Preventive repair", required: true, max: 1500, default: "Dear {recipient},\n\nQNBN will carry out a preventive repair on cable {{cable}} ({{cableName}}) during {{window}} (Doha time), before a degrading fibre breaks. Your circuits on it: {{circuits}}. {{interruption}}.\n\nIf this window clashes with critical activity, tell us within 3 working days and we will propose another.\n\n{agent}, QNBN Major Incident Communications" },
    ]),
    ...templates(NOTICE_VARS, [
      { key: "preventInterruption", label: "Preventive repair: some circuits interrupted", help: "Its {{interruption}} when some of the client's circuits have no diverse route", required: true, max: 300, default: "{{down}} may see up to 15 minutes' interruption" },
      { key: "preventNoInterruption", label: "Preventive repair: no interruption", help: "Its {{interruption}} otherwise", required: true, max: 300, default: "They switch to their diverse route: no interruption expected" },
    ]),
    ...templates({ ...MOVED_VARS, yourCircuits: ["The client's circuits: one of the two lines below", "Your circuits: A-1 and A-2."] }, [
      { key: "movedSubject", label: "Works moved: subject", required: true, max: 120, default: "Planned works moved: {{id}} now {{to}}" },
      { key: "movedMessage", label: "Works moved", required: true, max: 1500, default: "Dear {recipient},\n\nThe planned works {{id}} ({{type}}, {{where}}) move from {{from}} to {{to}} (Doha time), so that no other works overlap them. {{yourCircuits}}\n\nIf the new window clashes with critical activity, tell us within 3 working days and we will propose another.\n\n{agent}, QNBN Major Incident Communications" },
    ]),
    ...templates(MOVED_VARS, [
      { key: "movedCircuits", label: "Works moved: the client's circuits", help: "Its {{yourCircuits}} when the client has circuits on the works", required: true, max: 300, default: "Your circuits: {{circuits}}." },
      { key: "movedServices", label: "Works moved: no circuit listed", help: "Its {{yourCircuits}} otherwise", required: true, max: 300, default: "They touch services that use this route or site." },
    ]),
  ],
});

// ---------- what the missions ask partners' agents and QNBN's people (Admin › Messages) ----------
const PARTNER_VARS = {
  title: ["The root cause", "Fibre cut on LUS-WB-02"],
  cable: ["The cable", "LUS-WB-02"],
  cableName: ["The cable's name", "Lusail–West Bay trunk"],
  fibres: ["How many fibres it has", "288"],
  atKm: ["Where on the cable, “ at 7.05 km” (nothing when it is not located)", " at 7.05 km"],
  nearManhole: ["The manhole nearest the fault, “, near MH-LUS-118” (nothing when it is not known)", ", near MH-LUS-118"],
  permit: ["The dig permit on file there", "DP-26-4644"],
  holder: ["Who holds it", "Lusail Infra Contractors"],
};
const REPAIR_VARS = {
  cable: ["The cable", "WB-MS-01"],
  cableName: ["The cable's name", "West Bay–Msheireb core"],
  atKm: ["Where on the cable, “ at 2.60 km” (nothing when it is not located)", " at 2.60 km"],
  place: ["Where the crew works: the splice closure and its manhole, or the duct", "splice closure SC-WB-12 in manhole MH-WB-33"],
  window: ["The works' window (“the next 00:00–05:00 window” when none is free yet)", "Thu 26 Nov 01:00–04:00"],
  work: ["What the crew does there", "re-splice the 12 high-loss fibres in the closure"],
};
export const partnerMessages = defineMessages({
  id: "messages.partners",
  title: "NOC missions: requests to partners' agents",
  description: "What the NOC missions' agents ask partners' AI agents, agent to agent: Gulf FiberWorks for a splicing crew, Ashghal for a permit or a stop-work notice, Kahramaa when the mains come back and an operator's NOC to check its 5G site. {agent} and {recipient} in single braces, and the answers of earlier steps such as {Ashghal permit}, are filled in when the mission sends it.",
  editions: ["telecom"],
  fields: [
    ...templates({ ...pick(PARTNER_VARS, "title", "cable", "cableName", "fibres", "atKm", "nearManhole"), critical: ["The critical circuits to splice first, up to four, “ (UGN-MOI-P01 for UGN, …)” (nothing when there are none)", " (UGN-MOI-P01 for UGN, HMC-LUS-HC for HMC)"] }, [
      { key: "dispatchCrew", label: "Fibre cut: dispatch a splicing crew (Gulf FiberWorks)", required: true, max: 1500, default: "QNBN cable {{cable}} ({{cableName}}, {{fibres}} fibres) is cut{{atKm}}{{nearManhole}}. Dispatch your nearest splicing crew with a fusion splicer and an OTDR. Splice the critical fibres first{{critical}}, then the rest. Confirm the crew, the ETA and the work order." },
    ]),
    ...templates(pick(PARTNER_VARS, "title", "cable", "atKm", "nearManhole", "permit", "holder"), [
      { key: "emergencyPermit", label: "Fibre cut: emergency excavation permit (Ashghal)", help: "When a dig permit is on file near the break", required: true, max: 1500, default: "QNBN cable {{cable}} is cut{{atKm}}{{nearManhole}}, where {{holder}} works under permit {{permit}}. Our splicing crew needs to excavate around the break now: please confirm the permit holder working there and issue an emergency excavation permit with its reference." },
    ]),
    ...templates(pick(PARTNER_VARS, "title", "cable", "atKm", "nearManhole"), [
      { key: "emergencyPermitNone", label: "Fibre cut: emergency excavation permit (Ashghal), no dig permit on file", help: "When no dig permit is on file near the break", required: true, max: 1500, default: "QNBN cable {{cable}} is cut{{atKm}}{{nearManhole}}. Our splicing crew needs to excavate around the break now: please confirm the permit holder working there and issue an emergency excavation permit with its reference." },
    ]),
    ...templates(pick(PARTNER_VARS, "title", "cable", "cableName", "atKm", "nearManhole"), [
      { key: "bookCrew", label: "Cable losing light: book a splicing crew (Gulf FiberWorks)", required: true, max: 1500, default: "QNBN cable {{cable}} is losing light{{atKm}}{{nearManhole}}. Book a splicing crew for the next 00:00–05:00 window to re-splice the stressed fibres, with an OTDR test both ways. Confirm the slot and the work order." },
    ]),
    ...templates({ ...pick(PARTNER_VARS, "title", "cable", "cableName", "atKm", "nearManhole"), closure: ["The splice closure taking water", "SC-WB-12"] }, [
      { key: "bookCrewWater", label: "Water in a splice closure: book a splicing crew (Gulf FiberWorks)", required: true, max: 1500, default: "QNBN cable {{cable}} is taking water in splice closure {{closure}}{{atKm}}{{nearManhole}}. Book a splicing crew for the next 00:00–05:00 window to pump out the manhole, re-splice the wet fibres and reseal the closure, with an OTDR test both ways. Confirm the slot and the work order." },
    ]),
    ...templates(pick(PARTNER_VARS, "title", "cable", "atKm", "nearManhole", "permit", "holder"), [
      { key: "stopWork", label: "Digging next to a trunk: stop-work notice (Ashghal)", help: "When a dig permit is on file near the works", required: true, max: 1500, default: "Mechanical excavation is going on 3 m from QNBN trunk cable {{cable}}{{atKm}}{{nearManhole}}, near the works of {{holder}} (permit {{permit}}). Please issue a stop-work notice to whoever is digging and confirm who it is." },
    ]),
    ...templates(pick(PARTNER_VARS, "title", "cable", "atKm", "nearManhole"), [
      { key: "stopWorkNone", label: "Digging next to a trunk: stop-work notice (Ashghal), no dig permit on file", help: "When no dig permit is on file there", required: true, max: 1500, default: "Mechanical excavation is going on 3 m from QNBN trunk cable {{cable}}{{atKm}}{{nearManhole}} and no dig permit is on file there. Please issue a stop-work notice to whoever is digging and confirm who it is." },
      { key: "standbyCrew", label: "Digging next to a trunk: a splicing crew on standby (Gulf FiberWorks)", required: true, max: 1500, default: "Excavation next to QNBN trunk {{cable}}{{atKm}}{{nearManhole}}: Ashghal is stopping the works. Keep a splicing crew on standby near the site in case the cable is damaged, and confirm the crew and the ETA if called." },
    ]),
    ...templates({ title: PARTNER_VARS.title, site: ["The central office", "Lusail CO"] }, [
      { key: "mains", label: "Site on batteries: when the mains come back (Kahramaa)", required: true, max: 1500, default: "QNBN's {{site}} lost its 11 kV mains feed. When will the supply be restored, and is any planned work on that feeder?" },
    ]),
    ...templates({ title: PARTNER_VARS.title, cell: ["The 5G site (gNB)", "GNB-LUS-031"], cluster: ["Its cluster", "Lusail Marina"], operator: ["The operator whose site it is", "Ooredoo"], events: ["How often its link dropped, “12 events”", "12 events"], since: ["Since when (Doha time)", "14:02"] }, [
      { key: "operatorNoc", label: "5G site flapping: not QNBN's fibre (the operator's NOC)", required: true, max: 1500, default: "gNB {{cell}} ({{cluster}}) keeps losing its NG link ({{events}} since {{since}}), while QNBN's RFTS sees its backhaul fibre clean. Please check the radio and the transport card at the site; no QNBN fault is open." },
    ]),
    ...templates({ ...REPAIR_VARS, permits: ["The permits on file nearby, with their holders and distances", "DP-26-1001 (Ashghal roads, 120 m)"] }, [
      { key: "permitsCheck", label: "Preventive repair: check the permits (Ashghal)", help: "When permits are on file nearby", required: true, max: 1500, default: "QNBN needs to work at {{place}} on cable {{cable}} ({{cableName}}){{atKm}} during {{window}}: {{work}}. Permits on file nearby: {{permits}}. Which excavation permits are active there, and do we need a road-opening permit or a lane closure? Please confirm or issue it with its reference." },
    ]),
    ...templates(REPAIR_VARS, [
      { key: "permitsCheckNone", label: "Preventive repair: check the permits (Ashghal), none on file nearby", help: "When no permit is on file nearby", required: true, max: 1500, default: "QNBN needs to work at {{place}} on cable {{cable}} ({{cableName}}){{atKm}} during {{window}}: {{work}}. Which excavation permits are active there, and do we need a road-opening permit or a lane closure? Please confirm or issue it with its reference." },
    ]),
    ...templates({ ...REPAIR_VARS, quote: ["The price at the framework rates, line by line", "Call-out QAR 4,500 + 12 fibre joints × QAR 650 = QAR 7,800 + Closure re-entry kit QAR 950"], total: ["Its total", "QAR 13,250"] }, [
      { key: "bookRepair", label: "Preventive repair: book the crew (Gulf FiberWorks)", required: true, max: 1500, default: "Book a splicing crew for {{window}} at {{place}} (cable {{cable}}): {{work}}, then an OTDR test both ways. Ashghal: {Ashghal permit}. Confirm the crew, the work order and your price at the framework rates ({{quote}})." },
    ]),
  ],
});
const PLANT_VARS = {
  site: ["The central office", "Lusail CO"],
  title: ["The root cause on the alarm console", "Lusail CO equipment hall warming"],
  reasoning: ["Why the alarms point to it", "Two CRAC units tripped; the hall is 2 °C up in 20 minutes."],
};
const CLOSURE_VARS = {
  closure: ["The splice closure", "SC-WB-12"],
  manhole: ["Its manhole (“its manhole” when it is not known)", "MH-WB-33"],
  title: ["The root cause on the alarm console", "Humidity rising in SC-WB-12"],
  reasoning: ["Why the alarms point to it", "The closure's sensor reads 88% after rain."],
};
const OWNER_VARS = { conflict: ["The conflict on the change calendar", "Both paths of UGN-MOI-P01 on one night"], team: ["The change owner's team", "Transmission engineering (core & DWDM)"] };
const MOVE_VARS = { ...OWNER_VARS, id: ["The works to move", "CR-1001"], type: ["What the works are", "DWDM firmware"], where: ["Where", "Doha core ring"], from: ["The window it leaves", "Thu 26 Nov 01:00–03:00"], to: ["Its new window", "Sun 6 Dec 01:00–03:00"], notice: ["The notice the clients get, “10 working days”", "10 working days"] };
const KEEP_VARS = { ...OWNER_VARS, id: ["The works that keep their window", "PW-2310"], moving: ["The works that move", "CR-1001 and CR-1002"], moves: ["The works that move, with their new windows", "CR-1001 to Sun 6 Dec 01:00–03:00"] };
export const taskMessages = defineMessages({
  id: "messages.noc.tasks",
  title: "NOC missions: tasks for people",
  description: "What the NOC missions ask QNBN's people to do, on a Microsoft Teams card or by SMS, WhatsApp or email: check a central office's plant or a splice closure the alarms point to, or agree a new window for planned works caught in a conflict on the change calendar. The task is its title; the message says why. {agent} in single braces (and {recipient} in a message) is filled in when the mission hands the task over.",
  editions: ["telecom"],
  fields: [
    ...templates(PLANT_VARS, [
      { key: "hallTitle", label: "Equipment hall warming: the task", required: true, max: 120, default: "Check the CRAC units in the equipment hall at {{site}} and put the standby unit on duty" },
      { key: "doorTitle", label: "Hall door alarm: the task", required: true, max: 120, default: "Check the hall door at {{site}} and close the escorted visit properly" },
      { key: "batteryTitle", label: "Weak battery cell: the task", required: true, max: 120, default: "Check the weak battery cell at {{site}} and plan its replacement" },
      { key: "rectifierTitle", label: "Rectifier fan: the task", required: true, max: 120, default: "Check the rectifier module with the low fan at {{site}} and plan the swap" },
      { key: "plantMessage", label: "Central office checks: the message", help: "Under each of the four tasks above", max: 800, default: "{{title}}: {{reasoning}}" },
    ]),
    ...templates(CLOSURE_VARS, [
      { key: "closureTitle", label: "Humidity in a splice closure: the task", required: true, max: 120, default: "Check splice closure {{closure}} in {{manhole}} for water" },
      { key: "closureMessage", label: "Humidity in a splice closure: the message", max: 800, default: "{{title}}: {{reasoning}} Open the manhole, check the closure's seal and the humidity, and report what you find." },
    ]),
    ...templates(MOVE_VARS, [
      { key: "moveTitle", label: "Works to move: the task for their change owner", required: true, max: 120, default: "Agree the new window for {{id}}: {{to}}" },
      { key: "moveMessage", label: "Works to move: the message", max: 800, default: "{{type}} {{where}} ({{team}}) is in conflict: {{conflict}}. Yousef proposes to move it from {{from}} to {{to}} ({{notice}}' notice to the clients). Mark it done if your team can take the new window, or say why it can't." },
    ]),
    ...templates(KEEP_VARS, [
      { key: "keepTitle", label: "Works that keep their window: the task for their change owner", required: true, max: 120, default: "Keep {{id}} and agree that {{moving}} moves" },
      { key: "keepMessage", label: "Works that keep their window: the message", max: 800, default: "{{id}} ({{team}}) keeps its window; {{moves}} to clear the conflict: {{conflict}}. Mark it done to agree." },
    ]),
  ],
});
const TICKET_VARS = {
  title: ["The root cause", "Fibre cut on LUS-WB-02"],
  cable: ["The cable", "LUS-WB-02"],
  atKm: ["Where on the cable, “ at 7.05 km” (nothing when it is not located)", " at 7.05 km"],
};
export const ticketMessages = defineMessages({
  id: "messages.noc.tickets",
  title: "NOC triage: the trouble ticket",
  description: "The trouble ticket the triage opens on the most critical live service when no major incident has opened tickets: its subject, by the kind of fault, and its text. The ticket is kept in QNBN's trouble-ticket records.",
  editions: ["telecom"],
  fields: [
    ...templates({ ...TICKET_VARS, down: ["The circuits down, “3 circuits”", "3 circuits"] }, [{ key: "cutSubject", label: "Fibre cut: subject", required: true, max: 200, default: "Fibre cut on {{cable}}{{atKm}}: {{down}} down" }]),
    ...templates(TICKET_VARS, [{ key: "degradeSubject", label: "Cable losing light: subject", required: true, max: 200, default: "Preventive: fibre degrading on {{cable}}{{atKm}}" }]),
    ...templates({ title: TICKET_VARS.title, closure: ["The splice closure taking water", "SC-WB-12"] }, [{ key: "waterSubject", label: "Water in a splice closure: subject", required: true, max: 200, default: "Preventive: water in splice closure {{closure}}" }]),
    ...templates({ ...TICKET_VARS, atRisk: ["The circuits on the cable, “4 circuits”", "4 circuits"] }, [{ key: "digSubject", label: "Digging next to a trunk: subject", required: true, max: 200, default: "Excavation near trunk {{cable}}{{atKm}}: {{atRisk}} at risk" }]),
    ...templates({ title: TICKET_VARS.title, site: ["The central office (“Central office” when it is not known)", "Lusail CO"] }, [{ key: "powerSubject", label: "Site on batteries: subject", required: true, max: 200, default: "{{site}} on batteries: colocated equipment at risk" }]),
    ...templates({ title: TICKET_VARS.title, compression: ["How many alarms the root cause explains", "42 alarms → 1 root cause"], reasoning: ["Why the alarms point to it", "LOS on every fibre of the cable at once."] }, [{ key: "text", label: "Text", max: 1200, default: "{{title}}. {{compression}}. {{reasoning}}" }]),
  ],
});
const WORKS_APPROVAL_VARS = {
  ...pick(REPAIR_VARS, "cable", "cableName", "window", "work"),
  quote: ["The price at the framework rates, line by line", "Call-out QAR 4,500 + 12 fibre joints × QAR 650 = QAR 7,800 + Closure re-entry kit QAR 950"],
  total: ["Its total", "QAR 13,250"],
  limit: ["What Ziad may commit on his own", "QAR 25,000"],
  circuits: ["The circuits on the cable, “3 circuits”", "3 circuits"],
  unprotected: ["How many of them have no diverse route", "1"],
  protected: ["How many switch to their diverse route", "2"],
};
const MOVE_APPROVAL_VARS = {
  label: ["The kind of conflict", "Both paths of a critical circuit"],
  conflict: ["The conflict", "Both paths of UGN-MOI-P01 on one night"],
  moves: ["The works that move, with their new windows", "CR-1001 to Sun 6 Dec 01:00–03:00"],
  owners: ["The change owners who agreed", "Rajesh Menon and Dr. Noor Al-Ansari"],
};
const ASKED = "What the approver is asked, after “asks to” on their card in Microsoft Teams and in the app: one that starts with a verb (approve, sign off, book…) reads as it is, any other is quoted";
const PLAN_DETAIL = "Shown with the step on the mission's plan in the console";
export const approvalMessages = defineMessages({
  id: "messages.noc.approvals",
  title: "NOC missions: approvals",
  description: "What the NOC missions ask a person to approve: the purchase order and the planned works of a preventive repair, and the move that resolves a conflict on the change calendar. {Crew booking} in single braces, the crew's booking, is filled in when the mission reaches it.",
  editions: ["telecom"],
  fields: [
    ...templates(WORKS_APPROVAL_VARS, [
      { key: "poTitle", label: "Preventive repair: the purchase order", help: ASKED, required: true, max: 200, default: "Purchase order to Gulf FiberWorks: preventive repair on {{cable}}" },
      { key: "poDetail", label: "Preventive repair: the purchase order, detail", help: PLAN_DETAIL, max: 400, default: "{{quote}} = {{total}}, at the framework rates. Within Ziad's limit of {{limit}}; above it the duty NOC manager approves." },
      { key: "worksTitle", label: "Preventive repair: the planned works", help: ASKED, required: true, max: 200, default: "Approve the planned works on {{cable}}: {{window}}" },
      { key: "worksDetail", label: "Preventive repair: the planned works, detail", help: PLAN_DETAIL, max: 400, default: "Urgent preventive works (48 hours' notice): {{work}}. {{circuits}} on the cable: {{unprotected}} without a diverse route (up to 15 minutes' interruption each), {{protected}} switch to their diverse route. Crew: {Crew booking}." },
    ]),
    ...templates(MOVE_APPROVAL_VARS, [{ key: "moveTitle", label: "Conflict on the change calendar: the move", help: ASKED, required: true, max: 120, default: "Approve the move: {{moves}}" }]),
    ...templates({ ...MOVE_APPROVAL_VARS, kept: ["The works that keep their window", "PW-2310"] }, [
      { key: "moveDetail", label: "Conflict on the change calendar: the move, detail", help: `${PLAN_DETAIL}, when some of the works keep their window`, max: 400, default: "{{label}}: {{conflict}}. {{owners}} agreed. {{kept}} keeps its window. Each moved works gets the notice it needs (10 working days, 48 hours for an urgent change)." },
    ]),
    ...templates(MOVE_APPROVAL_VARS, [
      { key: "moveDetailAll", label: "Conflict on the change calendar: the move, detail, every works moving", help: `${PLAN_DETAIL}, when every works in the conflict moves`, max: 400, default: "{{label}}: {{conflict}}. {{owners}} agreed. Each moved works gets the notice it needs (10 working days, 48 hours for an urgent change)." },
    ]),
  ],
});

// ---------- who acts ----------
// The duty NOC manager approves and is told; the people below take the tasks the agents hand them.
export const DUTY_MANAGER = "c_noc_manager";
// The change owners of the change calendar's teams (the people the agents agree a new window with).
const OWNERS = {
  "Fibre maintenance": ["c_duty_engineer", "c_standby_engineer"],
  "Central office operations": ["c_co_facilities"],
  "Central office facilities": ["c_co_facilities"],
  "Transmission engineering (core & DWDM)": ["c_duty_engineer"],
  "Access network engineering (GPON)": ["c_standby_engineer"],
  "QNBN planned works (field operations)": ["c_duty_engineer", "c_standby_engineer"],
};
const personName = (key) => PACK.get(key)?.name ?? key;
// What each NOC playbook is worth by hand: the minutes of correlation, calls, bookings and notices it saves.
const MINUTES = { triage: 90, prevent: 150, resolve: 120 };

/** The step list in order: each step goes to the next unless it says where; "end" steps stop. */
function sequence(list) {
  const steps = list.filter(Boolean);
  return steps.map((s, i) => (s.type === "end" || s.next !== undefined ? s : { ...s, next: steps.slice(i + 1).find(Boolean)?.id ?? "" }));
}

/** A scenario of the Designer's shape (the foundation checks it with checkScenario before it starts). */
const scenario = ({ name, description, leadAgent, steps }) => ({ name: clip(name, 80), description: clip(description, 400), leadAgent, trigger: { type: "manual" }, subject: { type: "none" }, steps: sequence(steps) });

/** The agent and contact keys the mission will use (the refs and pack keys unless the foundation maps them here). */
function resolvers(ctx = {}) {
  const agent = (ref) => (typeof ctx.agentKey === "function" ? (ctx.agentKey(ref) ?? ref) : ref);
  const contact = (key) => (typeof ctx.contactKey === "function" ? (ctx.contactKey(key) ?? key) : key);
  return { agent, contact };
}

/** The clients behind a list of circuits, one per representative (critical and down first), with their circuits. */
function clientsOf(circuits) {
  const by = new Map();
  for (const c of circuits) {
    if (!c.contact || !PACK.has(c.contact)) continue;
    const e = by.get(c.contact) ?? { contact: c.contact, name: shortClient(c), person: personName(c.contact), circuits: [], down: [], rerouted: [], critical: false, monthlyQar: 0 };
    e.circuits.push(c.id);
    if (c.state === "down") e.down.push(c.id);
    if (c.state === "rerouted") e.rerouted.push(c.id);
    e.critical ||= c.criticality === "critical";
    e.monthlyQar += c.monthlyQar ?? 0;
    by.set(c.contact, e);
  }
  return [...by.values()].sort((a, b) => Number(b.critical) - Number(a.critical) || b.down.length - a.down.length || b.monthlyQar - a.monthlyQar || a.name.localeCompare(b.name));
}

/** The circuits riding a cable and what a fault on it does to each (down without a working diverse route, else rerouted). */
function ridingOn(segmentId, { down = null, rerouted = null } = {}) {
  const downSet = down ? new Set(down) : null;
  const moved = rerouted ? new Set(rerouted) : null;
  return NETWORK.circuits
    .filter((c) => c.path.includes(segmentId))
    .map((c) => ({ id: c.id, client: c.client, contact: c.contact, criticality: c.criticality, monthlyQar: c.monthlyQar ?? 0, type: c.type, state: downSet?.has(c.id) ? "down" : moved?.has(c.id) ? "rerouted" : !c.protection?.length || c.protection.includes(segmentId) ? "down" : "rerouted" }))
    .sort((a, b) => (RANK[a.criticality] ?? 3) - (RANK[b.criticality] ?? 3) || a.id.localeCompare(b.id));
}

// ---------- noc.triage ----------
const CONDITION = { "5G site": "flap", "cooling plant": "hall", "access control": "door", closure: "humidity" };

/** What kind of root cause a group is: the twin incident's kind, else the condition its alarms describe. */
export function triageKind(group) {
  if (group?.incident?.kind) return group.incident.kind;
  if (group?.type === "DC power plant") return /battery/i.test(group.title) ? "battery" : "rectifier";
  if (group?.type === "cable") return /traffic/i.test(group.title) ? "traffic" : "drift";
  return CONDITION[group?.type] ?? "condition";
}

/** The context of a triage: an incident's (shared with its war room) or the root cause's own place in the topology. */
export function triageContext(args = {}) {
  const label = clip(args.title ? `Triage: ${args.title}` : `Triage of ${args.incident ?? args.key ?? args.group ?? "a root cause"}`, 120);
  if (args.incident) return { kind: "incident", id: String(args.incident), label };
  return { kind: "alarm-group", id: String(args.key ?? args.group ?? ""), label };
}

/**
 * The facts of a root cause on the alarm console (`args`: { group, key, incident }): the group as correlated, the twin's
 * incident, the cable, site, closure or 5G site, the circuits and clients, the permits near the fault, QNBN's major
 * incident and its tickets, and the service to open a ticket on. `view` is the alarm console's, `state` the twin's.
 */
export function triageFacts(args = {}, { view = null, state = null, records = qnbn, now = Date.now() } = {}) {
  const twin = state ?? networkTwin.view();
  const v = view ?? alarmView({ minutes: Math.min(1440, Math.max(5, Number(args.minutes) || 60)), state: twin, now });
  const groups = v.groups ?? [];
  const g = (args.group && groups.find((x) => x.id === args.group)) ?? (args.incident && groups.find((x) => x.incident?.id === args.incident)) ?? (args.key && groups.find((x) => x.key === args.key && (!args.incident || x.incident?.id === args.incident))) ?? null;
  if (!g) throw fail(404, "That root cause is no longer on the alarm console: refresh it and choose another");
  const kind = triageKind(g);
  const incident = g.incident ? ((twin.incidents ?? []).find((i) => i.id === g.incident.id) ?? g.incident) : null;
  const closureId = g.key.startsWith("closure:") ? g.target : incident?.kind === "water" ? incident.target : null;
  const closure = closureId ? CLOSURE.get(closureId) : null;
  // The cable: the root cause's own, the incident's, else the one the splice closure sits on.
  const segmentId = g.key.startsWith("segment:") ? g.target : incident && SEGMENT.has(incident.target) ? incident.target : closure && SEGMENT.has(closure.segment) ? closure.segment : null;
  const seg = segmentId ? SEGMENT.get(segmentId) : null;
  const siteId = g.key.startsWith("site:") ? g.target : ["cooling", "access", "dcpower"].some((p) => g.key.startsWith(`${p}:`)) ? g.target : incident?.kind === "power" ? incident.target : null;
  const site = siteId ? SITE.get(siteId) : null;
  const cell = g.key.startsWith("cell:") ? CELL.get(g.target) : null;
  const at = Number.isFinite(incident?.km) ? incident.km : closure?.km ?? null;
  const near = seg && at != null ? NETWORK.closures.filter((c) => c.segment === seg.id).sort((a, b) => Math.abs(a.km - at) - Math.abs(b.km - at))[0] ?? null : closure;
  const permitOf = (id) => NETWORK.permits.find((p) => p.id === id) ?? null;
  const permit = (incident?.permit && permitOf(incident.permit)) ?? (seg && at != null ? NETWORK.permits.filter((p) => p.segment === seg.id && Math.abs(p.km - at) <= 1.2).sort((a, b) => Math.abs(a.km - at) - Math.abs(b.km - at))[0] : null) ?? null;
  // The circuits and the clients on the cable (the twin's impact for a cut; what a break would do otherwise). A power
  // failure is told to the operators colocated in the central office.
  let circuits = seg ? ridingOn(seg.id, kind === "cut" ? { down: incident?.impact?.down ?? null, rerouted: incident?.impact?.rerouted ?? null } : {}) : [];
  const clients = clientsOf(circuits);
  if (kind !== "cut") circuits = circuits.map((c) => ({ ...c, state: c.state === "down" ? "unprotected" : "protected" }));
  const operators = kind === "power" ? ["c_ooredoo", "c_vodafone"].filter((k) => PACK.has(k)) : [];
  // QNBN's major incident on the twin's fault (a cut or a power failure opens one, with a ticket per client).
  let mi = null;
  try {
    const found = incident ? (records.incidents?.() ?? []).find((m) => m.twinId === incident.id) : null;
    if (found) mi = { id: found.id, tickets: found.tickets ?? [], clients: found.clients ?? null };
  } catch {
    mi = null;
  }
  // The service a ticket is opened on when none was: the most critical live service on the cable (or at the site).
  let service = null;
  try {
    const items = seg ? (records.services?.({ segment: seg.id, status: "active", limit: 400 })?.items ?? []) : site ? (records.services?.({ status: "active", limit: 2000 })?.items ?? []).filter((s) => s.aEnd === site.id || s.bEnd === site.id) : [];
    const top = [...items].sort((a, b) => (RANK[a.criticality] ?? 3) - (RANK[b.criticality] ?? 3) || (b.mrc ?? 0) - (a.mrc ?? 0) || String(a.id).localeCompare(String(b.id)))[0];
    if (top) service = { id: top.id, client: top.clientName ?? top.client, criticality: top.criticality ?? null, count: items.length };
  } catch {
    service = null;
  }
  return {
    at: ISO(now),
    kind,
    group: { id: g.id, key: g.key, type: g.type, target: g.target, title: g.title, count: g.count, compression: g.compression, noiseRemovedPct: g.noiseRemovedPct, reasoning: g.reasoning, confidence: g.confidence, sources: g.sources.map((s) => `${s.label} ${s.count}`).join(", "), firstAt: g.firstAt, lastAt: g.lastAt, status: g.status, circuits: g.circuits, cells: g.cells },
    incident: incident ? { id: incident.id, kind: incident.kind, title: incident.title ?? g.title, at: incident.at ?? null, km: Number.isFinite(incident.km) ? incident.km : null, target: incident.target, missionId: incident.missionId ?? null } : null,
    cable: seg ? { id: seg.id, name: seg.name, fromName: SITE.get(seg.from)?.name ?? seg.from, toName: SITE.get(seg.to)?.name ?? seg.to, tier: seg.tier, fibres: seg.fibres, ring: seg.ring } : null,
    site: site ? { id: site.id, name: site.name } : null,
    closure: closure ? { id: closure.id, manhole: closure.manhole, km: closure.km } : null,
    near: near ? { id: near.id, manhole: near.manhole, km: near.km } : null,
    cell: cell ? { id: cell.id, operator: cell.operator, cluster: cell.cluster, partner: /vodafone/i.test(cell.operator ?? "") ? "vodafone-noc" : "ooredoo-noc" } : null,
    km: at,
    permit: permit ? { id: permit.id, holder: permit.holder, km: permit.km } : null,
    circuits,
    clients,
    operators,
    mi,
    service,
  };
}

/** What a triage is worth, by the facts: the month's revenue kept on the circuits it restores, the credits it avoids. */
export function triageValue(f) {
  const down = f.circuits.filter((c) => c.state === "down");
  const atStake = f.kind === "cut" ? down : [];
  return {
    revenueProtectedQar: Math.round(atStake.reduce((s, c) => s + (c.monthlyQar ?? 0), 0)),
    revenueRecoveredQar: 0,
    // Restored within the repair target instead of 4 hours late: the second tier of the SLA annex (10% of the monthly charge).
    creditsAvoidedQar: Math.round(atStake.reduce((s, c) => s + (c.monthlyQar ?? 0) * 0.1, 0)),
    daysSaved: 0,
    hoursReturned: MINUTES.triage / 60,
  };
}

/** The triage mission of a root cause, from its facts. `ctx` maps the refs and contact keys (optional). */
export function triageScenario(f, ctx = {}) {
  const { agent, contact } = resolvers(ctx);
  const g = f.group;
  const where = f.cable ? `${f.cable.id} (${f.cable.name})` : f.closure ? `${f.closure.id} (${f.closure.manhole})` : f.site ? f.site.name : f.cell ? `${f.cell.id} (${f.cell.operator}, ${f.cell.cluster})` : g.target;
  const kmText = f.km != null ? ` at ${km(f.km)} km` : "";
  const manhole = f.near ? `, near ${f.near.manhole}` : "";
  const down = f.circuits.filter((c) => c.state === "down");
  const rerouted = f.circuits.filter((c) => c.state === "rerouted");
  const critical = f.circuits.filter((c) => c.criticality === "critical");
  const words = triageMessages.get();
  const said = { title: g.title, cable: f.cable?.id ?? "", cableName: f.cable?.name ?? "", atKm: kmText, site: f.site?.name ?? "" };
  const asks = partnerMessages.get();
  const asked = { ...said, fibres: f.cable?.fibres, nearManhole: manhole, permit: f.permit?.id, holder: f.permit?.holder };
  const todo = taskMessages.get();
  const steps = [];
  const add = (step) => steps.push({ ...step, id: step.id ?? `s${steps.filter((s) => /^s\d+$/.test(s.id)).length + 1}` });

  add({ type: "task", agent: agent("operations"), title: "Correlate the alarms and confirm the root cause", detail: clip(`${g.compression}, ${g.noiseRemovedPct}% noise removed: ${g.reasoning} Confidence ${pct(g.confidence)}; sources ${g.sources}.`, 400) });

  // Tickets: the major incident's (one per client) are linked; otherwise Yousef opens one on the most critical service.
  const tickets = ticketMessages.get();
  const ticketVars = { title: g.title, cable: f.cable?.id ?? "", atKm: kmText, down: plural(down.length, "circuit"), closure: f.closure?.id ?? f.incident?.target, atRisk: plural(f.circuits.length, "circuit"), site: f.site?.name ?? "Central office", compression: g.compression, reasoning: g.reasoning };
  const ticketSubject = { cut: tickets.cutSubject, degrade: tickets.degradeSubject, water: tickets.waterSubject, dig: tickets.digSubject, power: tickets.powerSubject }[f.kind];
  const ticketTitle = ticketSubject ? line(ticketSubject, ticketVars) : null;
  if (ticketTitle) {
    if (f.mi?.tickets?.length) add({ type: "task", agent: agent("operations"), title: `Link the ${plural(f.mi.tickets.length, "trouble ticket")} of ${f.mi.id} to the root cause`, detail: clip(`Major incident ${f.mi.id}: ${f.mi.tickets.slice(0, 6).join(", ")}${f.mi.tickets.length > 6 ? "…" : ""} (one per client), all on ${where}${kmText}${manhole}.`, 400) });
    else if (f.service) add({ type: "record", agent: agent("operations"), title: `Open the trouble ticket on ${f.service.id}`, record: { action: "ticket.open", service: f.service.id, priority: f.kind === "cut" ? "P1" : f.kind === "power" ? "P2" : "P3", subject: clip(ticketTitle, 200), text: clip(fill(tickets.text, ticketVars), 1200) } });
  }

  if (f.kind === "cut") {
    add({ type: "partner", agent: agent("transport"), partner: "gulf-fiberworks", title: "Dispatch the nearest splicing crew", message: clip(fill(asks.dispatchCrew, { ...asked, critical: critical.length ? ` (${critical.slice(0, 4).map((c) => `${c.id} for ${shortClient(c)}`).join(", ")})` : "" }), 1500), capture: "Crew ETA" });
    add({ type: "partner", agent: agent("basel"), partner: "ashghal-permits", title: "Ask Ashghal for an emergency excavation permit", message: clip(fill(f.permit ? asks.emergencyPermit : asks.emergencyPermitNone, asked), 1500), capture: "Emergency permit" });
  } else if (f.kind === "degrade" || f.kind === "water") {
    add({ type: "partner", agent: agent("transport"), partner: "gulf-fiberworks", title: "Book a splicing crew for the next maintenance window", message: clip(fill(f.kind === "water" ? asks.bookCrewWater : asks.bookCrew, { ...asked, closure: f.closure?.id ?? f.incident?.target }), 1500), capture: "Splicing slot" });
  } else if (f.kind === "dig") {
    add({ type: "partner", agent: agent("basel"), partner: "ashghal-permits", title: "Ask Ashghal to stop the digging next to the trunk", message: clip(fill(f.permit ? asks.stopWork : asks.stopWorkNone, asked), 1500), capture: "Ashghal stop-work" });
    add({ type: "partner", agent: agent("transport"), partner: "gulf-fiberworks", title: "Stand a splicing crew by", message: clip(fill(asks.standbyCrew, asked), 1500), capture: "Crew on standby" });
  } else if (f.kind === "power") {
    add({ type: "email", agent: agent("transport"), to: contact("c_mep_contractor"), subject: clip(line(words.contractorSubject, said), 120), message: clip(fill(words.contractorMessage, said), 1500) });
    add({ type: "partner", agent: agent("transport"), partner: "kahramaa-grid", title: "Ask Kahramaa when the mains come back", message: clip(fill(asks.mains, asked), 1500), capture: "Kahramaa restoration" });
  } else if (f.kind === "flap") {
    add({ type: "partner", agent: agent("operations"), partner: f.cell?.partner ?? "ooredoo-noc", title: `Tell ${f.cell?.operator ?? "the operator"}'s NOC: not QNBN's fibre`, message: clip(fill(asks.operatorNoc, { title: g.title, cell: f.cell?.id, cluster: f.cell?.cluster, operator: f.cell?.operator, events: plural(g.count, "event"), since: dohaTime(Date.parse(g.firstAt)) }), 1500), capture: "Operator reply" });
  } else if (["hall", "door", "battery", "rectifier"].includes(f.kind)) {
    const plantVars = { site: f.site?.name, title: g.title, reasoning: g.reasoning };
    add({ type: "human", agent: agent("transport"), to: contact("c_co_facilities"), title: clip(line(todo[`${f.kind}Title`], plantVars), 120), message: clip(fill(todo.plantMessage, plantVars), 800), dueMinutes: 60, capture: "Facilities check", otherwise: "sstop" });
  } else if (f.kind === "humidity") {
    const closureVars = { closure: f.closure?.id ?? g.target, manhole: f.closure?.manhole ?? "its manhole", title: g.title, reasoning: g.reasoning };
    add({ type: "human", agent: agent("transport"), to: contact("c_duty_engineer"), title: clip(line(todo.closureTitle, closureVars), 120), message: clip(fill(todo.closureMessage, closureVars), 800), dueMinutes: 240, capture: "Closure check", otherwise: "sstop" });
  } else {
    add({ type: "task", agent: agent("aya"), title: f.kind === "traffic" ? "Log it: road traffic, no action" : `Keep ${g.target} on hourly watch`, detail: clip(f.kind === "traffic" ? `${g.reasoning} The DAS classifies it as road traffic: no works near the duct.` : `${g.reasoning} The loss is within tolerance; Aya compares the trend every hour and books a crew if it passes the threshold.`, 400) });
  }

  // Rania tells the affected clients (the critical and the ones down first): the same facts to each.
  const told = f.kind === "cut" ? f.clients.filter((c) => c.down.length || c.critical).slice(0, 3) : f.kind === "degrade" || f.kind === "water" ? f.clients.filter((c) => c.critical).slice(0, 2) : [];
  const toldContacts = f.kind === "power" ? f.operators.map((k) => ({ contact: k, name: CLIENT_OF_CONTACT.get(k)?.short ?? personName(k), circuits: [], down: [], rerouted: [] })) : told;
  for (const c of toldContacts) {
    if (f.kind === "cut") {
      const mine = [c.down.length ? `${listText(c.down.slice(0, 4))} ${c.down.length === 1 ? "is" : "are"} down` : null, c.rerouted.length ? `${listText(c.rerouted.slice(0, 4))} ${c.rerouted.length === 1 ? "runs" : "run"} on ${c.rerouted.length === 1 ? "its" : "their"} diverse route` : null].filter(Boolean).join("; ");
      const vars = { ...said, client: c.name, circuits: mine || "on the affected route" };
      add({ type: "email", agent: agent("rania"), to: contact(c.contact), subject: clip(line(words.cutSubject, vars), 120), message: clip(fill(words.cutMessage, vars), 1500) });
    } else if (f.kind === "power") {
      const vars = { ...said, client: c.name };
      add({ type: "email", agent: agent("rania"), to: contact(c.contact), subject: clip(line(words.powerSubject, vars), 120), message: clip(fill(words.powerMessage, vars), 1500) });
    } else {
      const vars = { ...said, client: c.name, circuits: listText(c.circuits.slice(0, 4)) };
      add({ type: "email", agent: agent("rania"), to: contact(c.contact), subject: clip(line(words.degradeSubject, vars), 120), message: clip(fill(words.degradeMessage, vars), 1500) });
    }
  }

  // The duty NOC manager is told what was done (a person in the loop), except for conditions that need no one.
  if (!["drift", "traffic"].includes(f.kind)) {
    const lines = [
      `${g.compression} (${g.noiseRemovedPct}% noise removed): ${g.reasoning}`,
      f.mi?.tickets?.length ? `Tickets: ${f.mi.tickets.length} under ${f.mi.id}.` : f.service && ticketTitle ? `Ticket opened on ${f.service.id}.` : null,
      f.kind === "cut" ? "Crew: {Crew ETA}\nPermit: {Emergency permit}" : f.kind === "degrade" || f.kind === "water" ? "Splicing slot: {Splicing slot}" : f.kind === "dig" ? "Ashghal: {Ashghal stop-work}\nStandby crew: {Crew on standby}" : f.kind === "power" ? "Kahramaa: {Kahramaa restoration}" : f.kind === "flap" ? "Operator: {Operator reply}" : null,
      toldContacts.length ? `Clients told: ${listText(toldContacts.map((c) => c.name))}.` : null,
    ].filter(Boolean);
    const managerVars = { ...said, details: lines.join("\n") };
    add({ type: "email", agent: agent("operations"), to: contact(DUTY_MANAGER), subject: clip(line(words.managerSubject, managerVars), 120), message: clip(fill(words.managerMessage, managerVars), 1500) });
  }

  add({ type: "d365", agent: agent("operations"), title: clip(`Triage: ${g.title}`, 120), detail: clip([`Root cause: ${g.title} (${g.compression}, confidence ${pct(g.confidence)})`, f.cable ? `Cable: ${f.cable.id}${kmText}${manhole}` : f.site ? `Site: ${f.site.name}` : null, f.mi ? `Major incident: ${f.mi.id}` : null, f.kind === "cut" ? "Gulf FiberWorks: {Crew ETA}\nAshghal: {Emergency permit}" : null, toldContacts.length ? `Clients told: ${toldContacts.map((c) => c.name).join(", ")}` : null].filter(Boolean).join("\n"), 800) });
  const summary = { cut: `Triaged: ${g.count} alarms → 1 cut on ${f.cable?.id} · crew {Crew ETA} · ${plural(toldContacts.length, "client")} told`, degrade: `Triaged: ${f.cable?.id} losing light · splicing slot booked`, water: `Triaged: water in ${f.closure?.id ?? "the closure"} · splicing slot booked`, dig: `Triaged: digging stopped next to ${f.cable?.id} · crew on standby`, power: `Triaged: ${f.site?.name} on batteries · generator and Kahramaa engaged`, flap: `Triaged: ${f.cell?.operator ?? "the operator"} told over A2A · not QNBN's fibre` }[f.kind] ?? `Triaged: ${g.title}`;
  add({ id: "send", type: "end", status: "completed", summary: clip(summary, 200) });
  if (steps.some((s) => s.otherwise === "sstop")) add({ id: "sstop", type: "end", status: "needs_attention", summary: "The person could not do the check: the duty NOC manager decides" });

  return scenario({
    name: `Triage: ${g.title}`,
    description: `${g.compression} on ${where}. Yousef confirms the root cause${ticketTitle ? " and the tickets" : ""}${f.kind === "cut" ? ", Karim dispatches Gulf FiberWorks over A2A, Basel asks Ashghal for an emergency permit and Rania tells the affected clients" : ""}${["drift", "traffic"].includes(f.kind) ? "" : "; the duty NOC manager is told"}.`,
    leadAgent: agent("operations"),
    steps,
  });
}

// ---------- noc.prevent ----------
// Gulf FiberWorks' framework rates (server/agent-mesh.js): call-out, per fibre joint, per metre of excavation.
const RATES = { callOut: 4500, joint: 650, excavationPerMetre: 1200, reentryKit: 950, resealKit: 1850, pumpOut: 900, ductRepair: 1600 };
// What Ziad may commit on his own (his Agent Studio limit); above it the duty NOC manager approves.
export const ZIAD_LIMIT = Number(TELECOM.specialists.find((s) => s.ref === "ziad")?.autonomy?.spendLimitQar ?? 25000);

/** The repair and its price at the framework rates: re-splice the tube at the fault, with the manhole or the duct work. */
export function preventQuote(kind, { nearClosure = true } = {}) {
  const joints = 12;
  const lines = [["Call-out", RATES.callOut], [`${joints} fibre joints × ${qar(RATES.joint)}`, joints * RATES.joint]];
  if (kind === "water") lines.push(["Pump out the manhole", RATES.pumpOut], ["Closure reseal kit", RATES.resealKit]);
  else if (nearClosure) lines.push(["Closure re-entry kit", RATES.reentryKit]);
  else lines.push([`Excavation 6 m × ${qar(RATES.excavationPerMetre)}`, 6 * RATES.excavationPerMetre], ["Duct repair", RATES.ductRepair]);
  return { joints, lines, total: lines.reduce((s, [, n]) => s + n, 0), text: lines.map(([what, n]) => `${what}${what.includes("×") ? " =" : ""} ${qar(n)}`).join(" + ") };
}

/** The first night the urgent preventive works can take: 01:00–04:00, 48 hours' notice, outside every freeze on the cable. */
export function preventWindow(segmentId, now = Date.now()) {
  const first = dohaMidnight(dohaDay(now + 48 * H)) + (dohaMidnight(dohaDay(now + 48 * H)) + H < now + 48 * H ? DAY : 0);
  for (let k = 0; k < 30; k++) {
    const start = first + k * DAY + H;
    const end = start + 3 * H;
    const item = { urgency: "urgent", level: "segment", segments: [segmentId], site: null };
    const frozen = freezesBetween(start, end).find((fz) => freezeApplies(fz, item));
    if (!frozen) return { start: ISO(start), end: ISO(end), window: windowLabel(start, end), night: dohaDate(start - 12 * H), skipped: k };
  }
  return null;
}

/**
 * The facts of a degrading cable (fibre monitoring): the cable, where and how much the loss grows and why, the circuits
 * and clients it carries (those without a diverse route first), the permits near it, the window for the repair and the
 * repair's price. Throws 404 for an unknown cable and 409 for one that is not degrading.
 */
export function preventFacts(segmentId, { cables = null, locate = null, now = Date.now() } = {}) {
  const id = String(segmentId ?? "").trim().toUpperCase();
  const seg = SEGMENT.get(id);
  if (!seg) throw fail(404, `There is no cable ${clip(segmentId, 30)} on QNBN's network`);
  const list = cables ?? cablesView({ now }).cables;
  const cable = list.find((c) => c.id === id) ?? null;
  if (!cable || !["degraded", "water"].includes(cable.monitor)) throw fail(409, `${id} is not degrading: the RFTS sees ${cable ? cable.lastTest.result.toLowerCase() : "no fault"}, so there is nothing to fix before it breaks`);
  const loc = locate ?? locateBreak(id, { now });
  const kind = cable.monitor === "water" ? "water" : "degrade";
  const near = loc?.nearest ?? null;
  const nearClosure = Boolean(near && near.distanceM <= 150);
  const circuits = ridingOn(id).map((c) => ({ ...c, state: c.state === "down" ? "unprotected" : "protected" }));
  const unprotected = circuits.filter((c) => c.state === "unprotected");
  const window = preventWindow(id, now);
  const quote = preventQuote(kind, { nearClosure });
  return {
    at: ISO(now),
    kind,
    cable: { id, name: seg.name, fromName: SITE.get(seg.from)?.name ?? seg.from, toName: SITE.get(seg.to)?.name ?? seg.to, tier: seg.tier, fibres: seg.fibres, ring: seg.ring, result: cable.lastTest.result, deltaDb: cable.lastTest.deltaDb },
    km: loc?.fromBothEnds?.cableKm ?? loc?.cableKm ?? cable.faultKm ?? null,
    lossDb: loc?.lossDb ?? null,
    cause: loc?.likelyCause ?? null,
    near: near ? { id: near.closureId, manhole: near.manhole, distanceM: near.distanceM } : null,
    nearClosure,
    permits: (loc?.permitsNearby ?? []).slice(0, 3).map((p) => ({ id: p.id, holder: p.holder, distanceM: p.distanceM })),
    circuits,
    unprotected: unprotected.length,
    protected: circuits.length - unprotected.length,
    monthlyAtRiskQar: Math.round(unprotected.reduce((s, c) => s + (c.monthlyQar ?? 0), 0)),
    clients: clientsOf(circuits.map((c) => ({ ...c, state: c.state === "unprotected" ? "down" : "rerouted" }))),
    window,
    quote,
    incident: loc?.incident ?? null,
  };
}

/** What preventing the break is worth: the month's revenue on the circuits it would take down, and the credits a cut costs. */
export function preventValue(f) {
  return {
    revenueProtectedQar: f.monthlyAtRiskQar,
    revenueRecoveredQar: 0,
    // A cut is repaired in about 6 hours: past a 4-hour target, the third tier of the SLA annex (15% of the monthly charge).
    creditsAvoidedQar: Math.round(f.monthlyAtRiskQar * 0.15),
    daysSaved: 0,
    hoursReturned: MINUTES.prevent / 60,
  };
}

/** The preventive repair mission of a degrading cable, from its facts. */
export function preventScenario(f, ctx = {}) {
  const { agent, contact } = resolvers(ctx);
  const c = f.cable;
  const kmText = f.km != null ? ` at ${km(f.km)} km` : "";
  const place = f.nearClosure && f.near ? `splice closure ${f.near.id} in manhole ${f.near.manhole}` : `the duct${kmText}${f.near ? ` (${f.near.distanceM} m from ${f.near.manhole})` : ""}`;
  const win = f.window?.window ?? "the next 00:00–05:00 window";
  const work = f.kind === "water" ? `pump out the manhole, re-splice the ${f.quote.joints} wet fibres and reseal the closure` : f.nearClosure ? `re-splice the ${f.quote.joints} high-loss fibres in the closure` : `open the duct, free the crushed section and re-splice the ${f.quote.joints} fibres`;
  const told = f.clients.slice(0, 3);
  const words = worksMessages.get();
  const asks = partnerMessages.get();
  const repair = { cable: c.id, cableName: c.name, atKm: kmText, place, window: win, work, permits: f.permits.map((p) => `${p.id} (${p.holder}, ${p.distanceM} m)`).join(", "), quote: f.quote.text, total: qar(f.quote.total) };
  const approvals = approvalMessages.get();
  const approval = { cable: c.id, cableName: c.name, window: win, work, quote: f.quote.text, total: qar(f.quote.total), limit: qar(ZIAD_LIMIT), circuits: plural(f.circuits.length, "circuit"), unprotected: f.unprotected, protected: f.protected };
  const noticeVars = (x) => {
    const vars = { cable: c.id, cableName: c.name, window: win, client: x.name, circuits: listText(x.circuits.slice(0, 4)), down: listText(x.down.slice(0, 4)) };
    return { ...vars, interruption: line(x.down.length ? words.preventInterruption : words.preventNoInterruption, vars) };
  };
  const steps = [
    { id: "s1", type: "task", agent: agent("aya"), title: `Confirm the loss trend on ${c.id}`, detail: clip(`${f.lossDb != null ? `+${Number(f.lossDb).toFixed(2)} dB` : c.result}${kmText} at ${place}, and still growing: ${f.cause ?? "a fibre degrading"}. If it breaks: ${plural(f.unprotected, "circuit")} down (${qar(f.monthlyAtRiskQar)} a month), ${plural(f.protected, "circuit")} on their diverse route.`, 400) },
    { id: "s2", type: "partner", agent: agent("basel"), partner: "ashghal-permits", title: "Check the permits with Ashghal", message: clip(fill(f.permits.length ? asks.permitsCheck : asks.permitsCheckNone, repair), 1500), capture: "Ashghal permit" },
    { id: "s3", type: "partner", agent: agent("ziad"), partner: "gulf-fiberworks", title: "Book Gulf FiberWorks for the repair", message: clip(fill(asks.bookRepair, repair), 1500), capture: "Crew booking" },
    { id: "s4", type: "approval", agent: agent("ziad"), title: line(approvals.poTitle, approval), op: "po.approve", amount: f.quote.total, signOff: false, detail: clip(fill(approvals.poDetail, approval), 400), next: "s5", otherwise: "sstop" },
    { id: "s5", type: "approval", agent: agent("operations"), title: line(approvals.worksTitle, approval), op: "booking.change", signOff: true, detail: clip(fill(approvals.worksDetail, approval), 400), next: told.length ? "s6" : "s9", otherwise: "sdeny" },
    ...told.map((x, i) => ({
      id: `s${6 + i}`,
      type: "email",
      agent: agent("rania"),
      to: contact(x.contact),
      subject: clip(line(words.preventSubject, noticeVars(x)), 120),
      message: clip(fill(words.preventMessage, noticeVars(x)), 1500),
      next: "s9",
    })).map((s, i, all) => (i < all.length - 1 ? { ...s, next: all[i + 1].id } : s)),
    { id: "s9", type: "d365", agent: agent("aya"), title: clip(`Preventive repair on ${c.id}: works approved for ${win}`, 120), detail: clip(`Fault: ${f.cause ?? c.result}${kmText}\nAshghal: {Ashghal permit}\nGulf FiberWorks: {Crew booking}\nPurchase order: ${qar(f.quote.total)} (Ziad, within his limit)\nApproved by the duty NOC manager\nClients told: ${told.map((x) => x.name).join(", ") || "none on the cable"}`, 800), next: "s10" },
    { id: "s10", type: "end", status: "completed", summary: clip(`Repair booked for ${win}: ${plural(f.circuits.length, "circuit")} kept from a break`, 200) },
    { id: "sstop", type: "end", status: "needs_attention", summary: "The purchase order was not approved: the duty NOC manager books the crew" },
    { id: "sdeny", type: "end", status: "needs_attention", summary: clip(`Works not approved: ${c.id} stays on hourly OTDR watch`, 200) },
  ];
  return scenario({
    name: `Fix it before it breaks: ${c.id}`,
    description: `${c.id} (${c.name}) is ${f.kind === "water" ? "taking water" : "losing light"}${kmText}. Aya confirms the trend, Basel checks the permits with Ashghal, Ziad books Gulf FiberWorks on a purchase order within his limit, the duty NOC manager approves the works and Rania tells the clients.`,
    leadAgent: agent("aya"),
    steps,
  });
}

// ---------- noc.resolve-conflict ----------
/**
 * The facts of a conflict on the change calendar: the conflict, its works, which move and to which window (the
 * calendar's own proposals), the change owners to agree with, and the clients of the moved works. 404 when the conflict
 * is not on the calendar, 409 when nothing can move.
 */
export function conflictFacts(conflictId, { calendar = changeCalendar, cal = null, now = Date.now() } = {}) {
  const view = cal ?? calendar.view({ days: 31, now });
  const c = view.conflicts.find((x) => x.id === conflictId) ?? null;
  if (!c) throw fail(404, "That conflict is no longer on the change calendar: it may have been resolved");
  const byId = new Map(view.items.map((i) => [i.id, i]));
  const moves = (c.moves ?? []).filter((m) => m.proposal && byId.get(m.id)?.live !== false && Date.parse(byId.get(m.id)?.start ?? 0) > now);
  if (!moves.length) throw fail(409, c.advice ?? "Nothing in this conflict can move: the duty NOC manager sequences it on the night");
  const items = c.items.map((id) => byId.get(id)).filter(Boolean);
  // One owner per works item (two items of one team are agreed with two of its people), at most three.
  const used = new Set();
  const owners = [];
  for (const it of items) {
    const team = OWNERS[it.team] ?? ["c_duty_engineer"];
    const key = team.find((k) => !used.has(k)) ?? team[0];
    if (used.has(key)) continue;
    used.add(key);
    owners.push({ contact: key, name: personName(key), item: it.id, team: it.team, moving: moves.some((m) => m.id === it.id) });
    if (owners.length >= 3) break;
  }
  const moved = moves.map((m) => {
    const it = byId.get(m.id);
    return { id: m.id, type: it?.type ?? "Works", where: it?.where ?? "", from: it?.window ?? "", to: m.proposal.window, start: m.proposal.start, end: m.proposal.end, notice: m.proposal.notice, source: it?.source ?? "cab", clients: it?.clients ?? [], circuits: it?.circuits ?? [] };
  });
  const keep = items.filter((it) => !moves.some((m) => m.id === it.id)).map((it) => it.id);
  // The clients of the moved works: those whose circuits the conflict puts at risk first, then the critical ones (each told once).
  const atRisk = new Set(c.circuits ?? []);
  const seen = new Set();
  const clients = [];
  for (const m of moved) {
    const score = (cl) => {
      const mine = m.circuits.filter((x) => x.clientId === cl.id);
      return mine.filter((x) => atRisk.has(x.id)).length * 100 + mine.filter((x) => x.criticality === "critical").length * 10 + mine.length;
    };
    const ranked = [...m.clients].sort((a, b) => score(b) - score(a) || a.name.localeCompare(b.name));
    for (const cl of ranked) {
      const contactKey = CLIENT.get(cl.id)?.contact;
      if (!contactKey || !PACK.has(contactKey) || seen.has(contactKey)) continue;
      seen.add(contactKey);
      clients.push({ contact: contactKey, name: cl.short ?? cl.name, item: m.id, circuits: m.circuits.filter((x) => x.clientId === cl.id).map((x) => x.id) });
    }
  }
  const critical = [...new Set(c.circuits ?? [])].map((id) => CIRCUIT.get(id)).filter(Boolean);
  return {
    at: ISO(now),
    conflict: { id: c.id, rule: c.rule, label: c.label, severity: c.severity, title: c.title, reason: c.reason, advice: c.advice ?? null, night: c.night, nightLabel: c.nightLabel },
    items: items.map((it) => ({ id: it.id, type: it.type, where: it.where, window: it.window, team: it.team, source: it.source })),
    moved,
    keep,
    owners,
    clients: clients.slice(0, 3),
    clientCount: clients.length,
    criticalMonthlyQar: Math.round(critical.reduce((s, x) => s + (x.monthlyQar ?? 0), 0)),
    criticalCircuits: critical.map((x) => x.id),
  };
}

/** What resolving it is worth: both paths of critical circuits kept (the top credit tier if they had gone down together). */
export function conflictValue(f) {
  return { revenueProtectedQar: f.conflict.rule === "protection-path" ? f.criticalMonthlyQar : 0, revenueRecoveredQar: 0, creditsAvoidedQar: f.conflict.rule === "protection-path" ? Math.round(f.criticalMonthlyQar * 0.2) : 0, daysSaved: 0, hoursReturned: MINUTES.resolve / 60 };
}

/** The mission that resolves a conflict on the change calendar, from its facts. */
export function conflictScenario(f, ctx = {}) {
  const { agent, contact } = resolvers(ctx);
  const c = f.conflict;
  const moveText = listText(f.moved.map((m) => `${m.id} to ${m.to}`));
  const steps = [{ id: "s1", type: "task", agent: agent("operations"), title: "Weigh the conflict and propose the windows", detail: clip(`${c.title}: ${c.reason} Proposal: ${f.keep.length ? `keep ${listText(f.keep)}; ` : ""}move ${moveText}.`, 400) }];
  const todo = taskMessages.get();
  f.owners.forEach((o, i) => {
    const mine = f.moved.find((m) => m.id === o.item);
    const vars = mine ? { conflict: c.title, team: o.team, id: mine.id, type: mine.type, where: mine.where, from: mine.from, to: mine.to, notice: plural(mine.notice ?? 0, "working day") } : { conflict: c.title, team: o.team, id: o.item, moving: listText(f.moved.map((m) => m.id)), moves: moveText };
    steps.push({
      id: `s${2 + i}`,
      type: "human",
      agent: agent("operations"),
      to: contact(o.contact),
      title: clip(line(mine ? todo.moveTitle : todo.keepTitle, vars), 120),
      message: clip(fill(mine ? todo.moveMessage : todo.keepMessage, vars), 800),
      dueMinutes: 120,
      capture: clip(`${firstName(o.name)} reply`, 40),
      otherwise: "sstop",
    });
  });
  const approvalId = `s${2 + f.owners.length}`;
  const approvals = approvalMessages.get();
  const approval = { label: c.label, conflict: c.title, moves: moveText, owners: f.owners.map((o) => o.name).join(" and "), kept: listText(f.keep) };
  steps.push({ id: approvalId, type: "approval", agent: agent("operations"), title: clip(line(approvals.moveTitle, approval), 120), op: "booking.change", signOff: true, detail: clip(fill(f.keep.length ? approvals.moveDetail : approvals.moveDetailAll, approval), 400), next: "smove", otherwise: "sdeny" });
  steps.push({ id: "smove", type: "task", agent: agent("operations"), title: clip(`Move ${moveText} on the change calendar`, 80), detail: clip(f.moved.map((m) => `${m.id} moves from ${m.from} to ${m.to}${m.source === "qnbn" ? " (whole nights; the clients are notified again)" : ""}.`).join(" "), 400) });
  const words = worksMessages.get();
  f.clients.forEach((x, i) => {
    const m = f.moved.find((y) => y.id === x.item) ?? f.moved[0];
    const vars = { client: x.name, circuits: listText(x.circuits.slice(0, 4)), id: m.id, type: m.type, where: m.where, from: m.from, to: m.to };
    const notice = { ...vars, yourCircuits: line(x.circuits.length ? words.movedCircuits : words.movedServices, vars) };
    steps.push({ id: `sn${i + 1}`, type: "email", agent: agent("rania"), to: contact(x.contact), subject: clip(line(words.movedSubject, notice), 120), message: clip(fill(words.movedMessage, notice), 1500) });
  });
  steps.push({ id: "srec", type: "d365", agent: agent("operations"), title: clip(`Change conflict resolved: ${c.title}`, 120), detail: clip([`Rule: ${c.label} (${c.severity})`, `Moved: ${moveText}`, f.keep.length ? `Kept: ${listText(f.keep)}` : null, `Agreed by: ${f.owners.map((o) => o.name).join(", ")}`, "Approved by the duty NOC manager", f.clients.length ? `Clients told: ${f.clients.map((x) => x.name).join(", ")}` : null].filter(Boolean).join("\n"), 800) });
  steps.push({ id: "send", type: "end", status: "completed", summary: clip(`Resolved: ${moveText}`, 200) });
  steps.push({ id: "sstop", type: "end", status: "needs_attention", summary: "A change owner could not take the new window: the duty NOC manager decides at the CAB" });
  steps.push({ id: "sdeny", type: "end", status: "needs_attention", summary: "The duty NOC manager kept the windows: the conflict stays for the CAB" });
  return scenario({
    name: `Resolve the conflict: ${c.title}`,
    description: `${c.label} on the night of ${c.nightLabel}. Yousef proposes ${moveText}; ${f.owners.map((o) => o.name).join(" and ")} agree; the duty NOC manager approves; the works move on the change calendar and Rania tells the clients.`,
    leadAgent: agent("operations"),
    steps,
  });
}

// ---------- the playbooks (found by the NOC registry) ----------
const text = (v, max) => (v == null ? null : clip(v, max) || null);
// The moment the foundation starts the mission at (a number or an ISO time), else now.
const nowOf = (ctx) => (typeof ctx?.now === "number" && Number.isFinite(ctx.now) ? ctx.now : Number.isFinite(Date.parse(ctx?.now)) ? Date.parse(ctx.now) : Date.now());
const triageArgs = (args = {}) => ({ incident: text(args.incident, 40), key: text(args.key, 80), group: text(args.group, 40), minutes: Number(args.minutes) || 60 });

export const playbooks = {
  "noc.triage": {
    label: "Let Yousef triage",
    describe: "Yousef confirms the root cause and opens the tickets, Karim dispatches Gulf FiberWorks over A2A, Basel asks Ashghal for an emergency permit when a cable is cut, Rania tells the affected clients and the duty NOC manager is told",
    service: null,
    area: "noc",
    agents: ["operations", "transport", "basel", "rania"],
    context: (args = {}) => triageContext({ incident: text(args.incident, 40), key: text(args.key, 80), group: text(args.group, 40), title: text(args.title, 100) }),
    value: (args = {}, ctx = {}) => {
      try {
        return triageValue(triageFacts(triageArgs(args), { now: nowOf(ctx) }));
      } catch {
        return null;
      }
    },
    build: async (args = {}, ctx = {}) => triageScenario(triageFacts(triageArgs(args), { now: nowOf(ctx) }), ctx),
  },
  "noc.prevent": {
    label: "Fix it before it breaks",
    describe: "Aya confirms the trend, Basel checks the permits with Ashghal over A2A, Ziad books Gulf FiberWorks on a purchase order within his limit, the duty NOC manager approves the planned works and Rania tells the clients; it ends with a Dynamics 365 case",
    service: null,
    area: "noc",
    agents: ["aya", "basel", "ziad", "operations", "rania"],
    context: (args = {}) => ({ kind: "cable", id: String(args.segment ?? "").trim().toUpperCase(), label: clip(`Preventive repair on ${String(args.segment ?? "the cable").trim().toUpperCase()}`, 120) }),
    value: (args = {}, ctx = {}) => {
      try {
        return preventValue(preventFacts(args.segment, { now: nowOf(ctx) }));
      } catch {
        return null;
      }
    },
    build: async (args = {}, ctx = {}) => preventScenario(preventFacts(args.segment, { now: nowOf(ctx) }), ctx),
  },
  "noc.resolve-conflict": {
    label: "Let the agents resolve it",
    describe: "Yousef weighs the conflict and proposes the windows, the change owners agree, the duty NOC manager approves, the works move on the change calendar, Rania tells the clients and Dynamics 365 records it",
    service: null,
    area: "noc",
    agents: ["operations", "rania"],
    context: (args = {}) => ({ kind: "change-conflict", id: String(args.conflict ?? ""), label: clip(`Conflict: ${args.title ?? args.conflict ?? "on the change calendar"}`, 120) }),
    value: (args = {}, ctx = {}) => {
      try {
        return conflictValue(conflictFacts(String(args.conflict ?? ""), { now: nowOf(ctx) }));
      } catch {
        return null;
      }
    },
    build: async (args = {}, ctx = {}) => conflictScenario(conflictFacts(String(args.conflict ?? ""), { now: nowOf(ctx) }), ctx),
  },
};
