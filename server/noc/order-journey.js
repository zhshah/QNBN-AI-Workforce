// The order journey (Network planning → Order journey): every open service order in QNBN's records against R5, gate by
// gate (feasibility, survey, wayleave and permits, civil works, cabling, splicing, OTDR acceptance, handover, billing,
// mapped to the records' stages), with its supply clock in QNBN's working days or its committed date, what blocks it (a
// permit pending with Ashghal, landlord access, civil works, a splicing slot, a client not ready), the predicted
// delivery date, the late-supply risk and the free days owed (by the annex's bands), and who has the next move: an AI
// agent, a person or a partner. "Chase the blocker" has the right agent message the right party (a partner's agent over
// A2A, a person by email) and logs it; "advance" moves the order on. The blockers and predictions are derived
// deterministically from each order's records. What the gates and stages are called, who has the move at each gate and
// how long each stage typically takes are customized in Admin › Processes (process.orders); the stages stay the records'.
// An order that came in through the order intake (server/order-intake.js: Dynamics 365 or the TM Forum API) shows where
// it came from and where its process stands, on its row and in its timeline.
import { EventEmitter } from "node:events";
import { randomBytes } from "node:crypto";
import { qnbn } from "../qnbn.js";
import { addWorkingHours, CLIENTS, hash, ORDER_STAGES, PRODUCTS, round, seeded, SLA, supplyCompensationDays, workingDaysBetween, workingHoursBetween } from "../qnbn-data.js";
import { NETWORK } from "../network-twin.js";
import { settings } from "../settings.js";
import { readJson, writeQueue } from "../store.js";
import { nocFile } from "./files.js";
import { connections } from "./connection.js";

const MAX_CHASES = 200;
const fail = (status, message) => Object.assign(new Error(message), { status });
const clip = (text, max) => {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const table = (entries) => Object.assign(Object.create(null), Object.fromEntries(entries));
const qar = (n) => `QAR ${Math.round(n ?? 0).toLocaleString("en-US")}`;
const ms = (iso) => (typeof iso === "number" ? iso : iso ? Date.parse(iso) : null);
const isoOf = (t) => (Number.isFinite(t) ? new Date(t).toISOString() : null);
const dayText = (t) => (Number.isFinite(t) ? new Date(t).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Qatar" }) : "–");
const SITE = table(NETWORK.sites.map((s) => [s.id, s]));
const CLIENT = table(CLIENTS.map((c) => [c.id, c]));
const INDUSTRIAL = new Set(["POP-RL", "POP-MSD"]);

// ---------- the gates, on the records' stages (as published; their names follow Admin › Processes) ----------
const GATE_LIST = [
  { key: "feasibility", label: "Feasibility and quote", stages: ["Received", "Feasibility", "Quoted", "Approved"] },
  { key: "survey", label: "Site survey", stages: ["Survey"] },
  { key: "permits", label: "Wayleave and permits", stages: ["Permits"], build: true },
  { key: "civil", label: "Civil works", stages: ["Civil works"], build: true },
  { key: "cabling", label: "Cabling", stages: [] },
  { key: "splicing", label: "Splicing", stages: ["Splicing"] },
  { key: "otdr", label: "OTDR acceptance", stages: ["OTDR acceptance"] },
  { key: "handover", label: "Handover", stages: ["Handover"] },
  { key: "billing", label: "Billing", stages: [] },
];
const CHECKLIST = {
  feasibility: ["Valid order received", "Route and spare fibres checked on the network twin", "Quote at the published tariff sent", "Client's acceptance and purchase order"],
  survey: ["Joint survey booked with the client", "Building entry, riser and termination room checked", "Design and as-built records updated"],
  permits: ["Road opening permit (Ashghal)", "Kahramaa no-objection", "Baladiya excavation permit", "Building owner's wayleave"],
  civil: ["Trench and ducts", "Manholes and joint boxes", "Road crossings", "Reinstatement inspected"],
  cabling: ["Cable blown into the duct", "Cable labelled at every manhole"],
  cablingReady: ["Spare fibres reserved in the building's lead-in", "Patch cords ready at the ODFs"],
  splicing: ["Fusion splices at the joints", "Fibres terminated on the ODFs", "Splice records in the GIS"],
  otdr: ["Bidirectional OTDR at 1310 and 1550 nm", "Loss under 0.3 dB per connector + 0.7 dB/km", "Report signed with the client"],
  handover: ["Service record active", "Handover pack: fibre IDs, ODF ports, test report", "Client told: ready for service"],
  billing: ["Billing from the ready-for-service date", "First invoice on the next run (27th cut-off)"],
};

// Who has the move at each gate, and who a blocker is chased with.
export const WHO = {
  reem: { kind: "agent", name: "Reem", role: "Service Delivery Agent", key: "frontoffice" },
  karim: { kind: "agent", name: "Karim", role: "Field Dispatch Agent", key: "transport" },
  basel: { kind: "agent", name: "Basel", role: "Permits & Third-Party Damage Agent", key: "frontoffice" },
  ziad: { kind: "agent", name: "Ziad", role: "Supply Chain & Partner Agent", key: "transport" },
  amira: { kind: "agent", name: "Amira", role: "SLA & Regulatory Agent", key: "finance" },
  noor: { kind: "person", name: "Noor Al-Jaber", role: "Key Account Manager", contact: "c_account_manager" },
  khalid: { kind: "person", name: "Khalid Al-Marri", role: "Duty Field Engineer", contact: "c_duty_engineer" },
  ashghal: { kind: "partner", name: "Ashghal permits desk", role: "Public Works Authority (Ashghal)", partner: "ashghal-permits", contact: "c_ashghal_engineer" },
  kahramaa: { kind: "partner", name: "Kahramaa grid operations", role: "Kahramaa", partner: "kahramaa-grid", contact: null },
  gfw: { kind: "partner", name: "Gulf FiberWorks", role: "Splicing and civil works contractor", partner: "gulf-fiberworks", contact: "c_splicing_lead" },
};
const GATE_OWNER = { feasibility: "reem", survey: "karim", permits: "basel", civil: "gfw", cabling: "gfw", splicing: "gfw", otdr: "khalid", handover: "reem", billing: "amira" };

// Typical working days per stage as published: [a ready-for-service building (patching, not civil works), with new build].
const STAGE_DAYS = { Received: [0.25, 0.25], Feasibility: [0.5, 1], Quoted: [0.5, 1], Approved: [0.25, 0.5], Survey: [0.5, 2], Permits: [0, 8], "Civil works": [0, 6], Splicing: [0.5, 1], "OTDR acceptance": [0.5, 1], Handover: [0.25, 0.5] };
const SKIPPED = ["Permits", "Civil works"];
const andList = (list) => (list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list.at(-1)}` : (list[0] ?? ""));
const sameIds = (list, ids) => list.length === ids.length && ids.every((id) => list.includes(id));
export const orderSettings = settings.define({
  id: "process.orders",
  title: "Order journey",
  area: "Processes",
  description: "A service order's journey from the request to the handover: what each stage of QNBN's records and each gate of the journey is called, who has the move at each gate, and how many working days each stage typically takes. The order journey plans every order with them and predicts its delivery; the stages themselves stay the records' own.",
  editions: ["telecom"],
  read: "role",
  fields: [
    {
      key: "stages",
      label: "Stages",
      help: "Typical working days for each stage, for a building that is ready for service (which skips permits and civil works) and for one that needs new build: the journey fits them into each order's committed window. Splicing and the acceptance test take at least this long, more for many fibres (a day for every 48 fibres spliced, every 96 tested). The stages and their order are the records' own.",
      type: "list",
      unique: "stage",
      min: ORDER_STAGES.length,
      max: ORDER_STAGES.length,
      fields: [
        { key: "stage", label: "Stage", type: "text", locked: true, max: 40, default: ORDER_STAGES[0] },
        { key: "label", label: "Shown as", type: "text", required: true, max: 40, default: ORDER_STAGES[0] },
        { key: "readyDays", label: "Ready building (working days)", help: "Typical working days when the building is ready for service", type: "number", min: 0, max: 30, step: 0.25, default: 0.25 },
        { key: "buildDays", label: "New build (working days)", help: "Typical working days when the order needs new build", type: "number", min: 0, max: 120, step: 0.25, default: 0.25 },
      ],
      default: ORDER_STAGES.map((stage) => ({ stage, label: stage, readyDays: STAGE_DAYS[stage][0], buildDays: STAGE_DAYS[stage][1] })),
    },
    {
      key: "gates",
      label: "Gates",
      help: "The journey's gates over the stages, from feasibility to billing, in the journey's own order: the name each shows and who has the move there (the agent, person or partner the board names and the timeline follows).",
      type: "list",
      unique: "gate",
      min: GATE_LIST.length,
      max: GATE_LIST.length,
      fields: [
        { key: "gate", label: "Gate", type: "text", locked: true, max: 20, default: GATE_LIST[0].key },
        { key: "label", label: "Shown as", type: "text", required: true, max: 60, default: GATE_LIST[0].label },
        { key: "owner", label: "Has the move", type: "select", options: [...Object.entries(WHO).map(([value, w]) => ({ value, label: `${w.name} · ${w.role}` })), { value: "client", label: "The client's representative" }], default: GATE_OWNER[GATE_LIST[0].key] },
      ],
      default: GATE_LIST.map((g) => ({ gate: g.key, label: g.label, owner: GATE_OWNER[g.key] })),
    },
  ],
  validate(v) {
    const errors = [];
    if (!sameIds(v.stages.map((s) => s.stage), ORDER_STAGES)) errors.push(`Stages: the records' own ${ORDER_STAGES.length}, ${ORDER_STAGES[0]} to ${ORDER_STAGES.at(-1)}, each once`);
    if (!sameIds(v.gates.map((g) => g.gate), GATE_LIST.map((g) => g.key))) errors.push(`Gates: the journey's own ${GATE_LIST.length}, ${GATE_LIST[0].key} to ${GATE_LIST.at(-1).key}, each once`);
    if (errors.length) return errors;
    const skipped = v.stages.filter((s) => SKIPPED.includes(s.stage) && s.readyDays > 0).map((s) => s.stage);
    if (skipped.length) errors.push(`${andList(skipped)}: a building that is ready for service skips ${skipped.length > 1 ? "them" : "it"} (0 working days)`);
    if (!v.stages.some((s) => s.readyDays > 0)) errors.push("Stages: some working days for a building that is ready for service");
    if (!v.stages.some((s) => s.buildDays > 0)) errors.push("Stages: some working days for an order with new build");
    return errors;
  },
});
let rules = null;
function journeyRules() {
  if (!rules) {
    const v = orderSettings.get();
    rules = { stages: table(v.stages.map((s) => [s.stage, s])), gates: table(v.gates.map((g) => [g.gate, g])) };
  }
  return rules;
}
settings.on("change", ({ id }) => {
  if (id === "process.orders") rules = null;
});
/** What a stage of the records is called (Admin › Processes). */
export const stageLabel = (stage) => journeyRules().stages[stage]?.label ?? stage;
/** The gates (key, label, the records' stages on them, `build`: skipped by a ready-for-service building), named as customized. */
export const GATES = GATE_LIST.map((g) => Object.freeze(Object.defineProperty({ ...g }, "label", { enumerable: true, get: () => journeyRules().gates[g.key]?.label ?? g.label })));
const gateOwner = (key) => journeyRules().gates[key]?.owner ?? GATE_OWNER[key];
const clientParty = (o) => {
  const c = CLIENT[o.client];
  return { kind: "client", name: c?.name ?? o.clientName ?? o.client, role: "the client's representative", contact: c?.contact ?? null };
};
const owner = (key, o) => (key === "client" ? clientParty(o) : WHO[key]);

// What blocks an order, by stage: [title, detail, party, the agent who chases, how, extra working days].
const BLOCKERS = {
  po: { title: "Purchase order awaited", detail: (o) => `${clientParty(o).name} has the quote but has not sent the signed order form and purchase order`, party: "client", agent: "noor", channel: "email", delay: [1, 2] },
  landlord: { title: "Landlord access", detail: (o) => `The building owner at ${siteName(o.bEnd)} has not confirmed riser and roof access for the joint survey`, party: "client", agent: "reem", channel: "email", delay: [1, 3] },
  permit: { title: "Permit pending with Ashghal", detail: () => "The road opening permit for the new duct is still in Ashghal's review", party: "ashghal", agent: "basel", channel: "a2a", delay: [1, 3] },
  kahramaa: { title: "Kahramaa no-objection outstanding", detail: () => "Kahramaa's no-objection for digging near its cables has not been issued", party: "kahramaa", agent: "basel", channel: "a2a", delay: [1, 2] },
  civil: { title: "Civil works: night lane closure", detail: () => "The trenchless road crossing needs a night lane closure: Gulf FiberWorks has not confirmed the crew and the traffic plan", party: "gfw", agent: "karim", channel: "a2a", delay: [1, 2] },
  splicing: { title: "Splicing slot", detail: () => "Gulf FiberWorks' fusion-splicing teams are booked: the next slot is not confirmed", party: "gfw", agent: "ziad", channel: "a2a", delay: [1, 2] },
  plant: { title: "Plant access for the splicing team", detail: (o) => `QatarEnergy's work permit and site induction for the splicing team at ${siteName(INDUSTRIAL.has(o.aEnd) ? o.aEnd : o.bEnd)} are not through yet`, party: "client", agent: "reem", channel: "email", delay: [1, 3] },
  ready: { title: "Client not ready", detail: (o) => `${clientParty(o).name}'s equipment room and ODF are not ready for the joint acceptance test`, party: "client", agent: "reem", channel: "email", delay: [1, 2] },
};
const siteName = (id) => SITE[id]?.name ?? id ?? "the site";

/** The stages an order goes through (a ready-for-service building skips permits and civil works). */
export const flowOf = (o) => ORDER_STAGES.filter((s) => !o.rfsBuilding || !["Permits", "Civil works"].includes(s));

/** Typical working days per stage for this order (Admin › Processes): a ready-for-service building is quick, patching rather than civil works; splicing and the acceptance test grow with the fibres. */
function stageDays(o) {
  const fibres = (PRODUCTS[o.product]?.fibres ?? 2) * Math.max(1, o.connections ?? 1);
  const { stages } = journeyRules();
  const typical = (stage) => stages[stage]?.[o.rfsBuilding ? "readyDays" : "buildDays"] ?? 0;
  const days = Object.fromEntries(flowOf(o).map((stage) => [stage, typical(stage)]));
  days.Splicing = Math.max(typical("Splicing"), Math.ceil((fibres * 2) / 96));
  days["OTDR acceptance"] = Math.max(typical("OTDR acceptance"), Math.ceil(fibres / 96));
  return days;
}

const wd = (a, b) => (b > a ? workingHoursBetween(a, b) / 24 : -workingHoursBetween(b, a) / 24);

/** The R5 supply clock: working days since the order against R5's supply time (a ready-for-service building) or the committed date. */
export function supplyClock(o, now = Date.now()) {
  const ordered = ms(o.orderedAt);
  const committed = ms(o.committedAt);
  const elapsed = round(Math.max(0, wd(ordered, now)), 1);
  const target = o.rfsBuilding ? SLA.supplyWorkingDays : (o.targetDays ?? Math.round(Math.max(1, wd(ordered, committed))));
  const left = round(wd(now, committed), 1);
  const lateNow = now > committed ? workingDaysBetween(committed, now) : 0;
  return {
    regime: o.rfsBuilding ? "R5" : "committed",
    label: o.rfsBuilding ? `R5 · ${SLA.supplyWorkingDays} working days` : `Committed · ${target} working days`,
    targetDays: target,
    elapsedDays: elapsed,
    leftDays: left,
    dueAt: isoOf(committed),
    lateDays: lateNow,
    share: target ? Math.min(1.5, elapsed / target) : 1,
  };
}
/** What blocks an order now, from its stage and its records (deterministic per order), with what its last chase got. */
function blockersOf(o, stage, entered, now, chases, typicalDays) {
  const rand = seeded(hash(`journey:${o.id}:${stage}`));
  const industrial = INDUSTRIAL.has(o.aEnd) || INDUSTRIAL.has(o.bEnd);
  const keys = [];
  if (stage === "Quoted" && (o.atRisk || rand() < 0.3)) keys.push("po");
  if (stage === "Approved" && (o.atRisk || rand() < 0.12)) keys.push("po");
  if (stage === "Survey" && !o.rfsBuilding && (o.atRisk || rand() < 0.4)) keys.push("landlord");
  if (stage === "Permits") {
    keys.push("permit");
    if (rand() < 0.3) keys.push("kahramaa");
  }
  if (stage === "Civil works" && (o.atRisk || rand() < 0.35)) keys.push("civil");
  if (stage === "Splicing" && industrial) keys.push("plant");
  else if (stage === "Splicing" && (o.atRisk || rand() < 0.25)) keys.push("splicing");
  if (stage === "OTDR acceptance" && (o.atRisk || ms(o.committedAt) < now || rand() < 0.3)) keys.push("ready");
  // A permit still inside the authority's usual review time costs nothing yet; beyond it, every day counts.
  const overdue = wd(entered, now) > 0.6 * typicalDays;
  return keys.map((key) => {
    const b = BLOCKERS[key];
    const r = seeded(hash(`blocker:${o.id}:${key}`));
    const [lo, hi] = b.delay;
    const delay = key === "permit" && !overdue ? 0 : lo + Math.floor(r() * (hi - lo + 1));
    const last = chases.find((c) => c.orderId === o.id && c.blocker === key) ?? null;
    // A chase the party answered takes a day off the delay.
    return { key, title: b.title, detail: b.detail(o), since: isoOf(entered), party: owner(b.party, o), chaser: WHO[b.agent], channel: b.channel, delayDays: last?.status === "answered" ? Math.max(0, delay - 1) : delay, chased: last ? { at: last.at, by: last.by, status: last.status, to: last.to, reply: last.reply, detail: last.detail } : null };
  });
}

const productName = (code) => PRODUCTS[code]?.name ?? code;

/**
 * One order's journey: its gates with their planned, actual and predicted dates, the supply clock, blockers, the predicted
 * delivery date and the free days owed if it is late, the next owner and its timeline. Pure: `now`, the order's field
 * `jobs`, third-party `works` on its route, the `chases` log, the `design` it came from and, for an order that came in
 * through the order intake (server/order-intake.js), `intake` (where it came from, its process and what happened) can be given.
 */
export function journeyOf(o, { now = Date.now(), jobs = [], works = [], chases = [], design = null, segments = null, intake = null } = {}) {
  const flow = flowOf(o);
  const stage = flow.includes(o.stage) ? o.stage : flow[0];
  const si = flow.indexOf(stage);
  const done = o.status === "completed";
  const days = stageDays(o);
  const ordered = ms(o.orderedAt);
  const committed = ms(o.committedAt);
  const typical = flow.reduce((s, x) => s + days[x], 0);
  // The plan fits the typical durations into the committed window; the forecast never stretches work to fill spare time.
  const scale = Math.min(1.5, Math.max(0.6, Math.max(1, wd(ordered, committed)) / typical));
  const pace = Math.min(1, scale);
  const entryOf = (st) => ms([...(o.stages ?? [])].reverse().find((h) => h.stage === st)?.at);
  const entered = entryOf(stage) ?? ordered;
  const inStage = Math.max(0, wd(entered, now));
  const blockers = done ? [] : blockersOf(o, stage, entered, now, chases, days[stage] ?? 1);
  const delay = blockers.reduce((s, b) => s + b.delayDays, 0);
  const plannedEnd = {};
  let cum = 0;
  for (const x of flow) {
    cum += days[x] * scale;
    plannedEnd[x] = addWorkingHours(ordered, cum * 24);
  }
  const predictedEnd = {};
  let rem = done ? 0 : Math.max(0.2, days[stage] * pace - inStage) + delay;
  if (!done) {
    predictedEnd[stage] = addWorkingHours(now, rem * 24);
    for (const x of flow.slice(si + 1)) {
      rem += days[x] * pace;
      predictedEnd[x] = addWorkingHours(now, rem * 24);
    }
  }
  const predicted = done ? ms(o.rfsAt) : predictedEnd[flow.at(-1)];
  const lateDays = predicted > committed ? workingDaysBetween(committed, predicted) : 0;
  const freeDays = supplyCompensationDays(lateDays);
  const clock = supplyClock(o, now);
  const slack = round(wd(predicted, committed), 1);
  const risk = done ? (lateDays ? "delivered_late" : "delivered") : lateDays > 0 || clock.lateDays > 0 ? "late" : blockers.length || o.atRisk || slack < 0.5 ? "at_risk" : "on_track";
  const fibres = (PRODUCTS[o.product]?.fibres ?? 2) * Math.max(1, o.connections ?? 1);

  const progress = Math.min(0.95, inStage / Math.max(0.2, days[stage] * scale));
  const gates = GATES.map((g) => {
    const inFlow = g.stages.filter((s) => flow.includes(s));
    const lastStage = g.key === "cabling" ? (o.rfsBuilding ? "Survey" : "Civil works") : g.key === "billing" ? "Handover" : inFlow.at(-1);
    let status;
    if (g.build && o.rfsBuilding) status = "skipped";
    else if (done) status = "done";
    else if (g.key === "billing") status = "pending";
    else if (g.key === "cabling") status = si >= flow.indexOf("Splicing") ? "done" : stage === "Civil works" ? "next" : "pending";
    else if (inFlow.includes(stage)) status = blockers.length ? "blocked" : "current";
    else status = Math.max(...inFlow.map((s) => flow.indexOf(s))) < si ? "done" : "pending";
    const items = g.key === "cabling" && o.rfsBuilding ? CHECKLIST.cablingReady : CHECKLIST[g.key];
    const ticked = status === "done" ? items.length : ["current", "blocked"].includes(status) ? (g.key === "feasibility" ? g.stages.indexOf(stage) : Math.floor(progress * items.length)) : 0;
    const started = inFlow.map(entryOf).find(Number.isFinite) ?? null;
    return {
      key: g.key,
      label: g.key === "cabling" && o.rfsBuilding ? `${g.label} (existing lead-in: patching only)` : g.label,
      status,
      owner: owner(gateOwner(g.key), o),
      startedAt: isoOf(started),
      plannedAt: g.build && o.rfsBuilding ? null : isoOf(plannedEnd[lastStage] ?? null),
      predictedAt: status === "done" || status === "skipped" ? null : isoOf(predictedEnd[lastStage] ?? null),
      checklist: items.map((label, i) => ({ label, done: i < ticked })),
    };
  });

  const current = gates.find((g) => ["current", "blocked"].includes(g.status));
  const nextOwner = blockers.length
    ? { ...blockers[0].party, why: `${blockers[0].title}: ${blockers[0].chaser.name} chases ${blockers[0].party.name}` }
    : current
      ? { ...current.owner, why: `${current.label}: ${stageLabel(stage)}` }
      : { ...WHO.reem, why: done ? "Delivered" : "Next stage" };
  const jobsOf = jobs.filter((j) => j.order === o.id);
  const timeline = [
    ...(o.stages ?? []).map((h) => ({ at: h.at, label: h.stage === "Received" ? "Order received" : `Stage: ${stageLabel(h.stage)}`, detail: o.channel && h.stage === "Received" ? `by ${o.channel}` : null, tone: "info", kind: "stage" })),
    ...jobsOf.map((j) => ({ at: isoOf(ms(j.completedAt ?? j.dispatchedAt)), label: `${j.type}: ${j.crew}`, detail: j.completedAt ? "done" : j.status, tone: j.completedAt ? "ok" : "ai", kind: "crew" })),
    ...chases.filter((c) => c.orderId === o.id).map((c) => ({ at: c.at, label: `${c.agent} chased ${c.to}: ${BLOCKERS[c.blocker]?.title ?? c.blocker}`, detail: c.reply ?? c.detail, tone: c.status === "answered" || c.status === "sent" ? "ok" : "warn", kind: "chase" })),
    ...(design ? [{ at: design.at, label: `Designed in the connection designer (${design.id})`, detail: design.summary, tone: "ai", kind: "design" }] : []),
    ...(intake?.events ?? []).map((x) => ({ at: x.at, label: x.label, detail: x.detail ?? null, tone: x.tone ?? "ai", kind: "intake" })),
    ...(!done ? [{ at: isoOf(committed), label: "Committed ready-for-service date", detail: clock.label, tone: committed < now ? "bad" : "info", kind: "due" }, { at: isoOf(predicted), label: "Predicted ready for service", detail: lateDays ? `${lateDays} working day${lateDays === 1 ? "" : "s"} late: ${freeDays} free days owed` : `${slack} working days to spare`, tone: lateDays ? "bad" : risk === "at_risk" ? "warn" : "ok", kind: "forecast" }] : [{ at: o.rfsAt, label: "Ready for service", detail: o.onTime ? "on time" : `${o.delayDays} working days late`, tone: o.onTime ? "ok" : "warn", kind: "rfs" }]),
  ]
    .filter((x) => x.at)
    .sort((x, y) => ms(x.at) - ms(y.at));
  const route = segments ?? o.feasibility?.route?.segments ?? [];
  const workRisks = works.filter((w) => route.includes(w.segment) && (w.risk ?? 0) >= 0.5).slice(0, 4).map((w) => ({ id: w.id, holder: w.holder, project: w.project ?? null, segment: w.segment, km: w.km, risk: w.risk }));
  return {
    id: o.id,
    title: o.title,
    client: o.client,
    clientName: o.clientName ?? CLIENT[o.client]?.name ?? o.client,
    clientShort: CLIENT[o.client]?.short ?? o.client,
    product: o.product,
    productName: productName(o.product),
    connections: o.connections ?? 1,
    fibres,
    aEnd: o.aEnd,
    aEndName: siteName(o.aEnd),
    bEnd: o.bEnd,
    bEndName: siteName(o.bEnd),
    region: o.region ?? null,
    channel: o.channel ?? null,
    status: o.status,
    stage,
    stageIndex: si,
    flow,
    gate: current?.key ?? (done ? "handover" : GATES.find((g) => g.stages.includes(stage))?.key ?? "feasibility"),
    rfsBuilding: Boolean(o.rfsBuilding),
    orderedAt: isoOf(ordered),
    committedAt: isoOf(committed),
    mrc: o.mrc ?? 0,
    nrc: o.nrc ?? 0,
    quoteQar: o.quoteQar ?? 0,
    showcase: Boolean(o.showcase),
    live: Boolean(o.live),
    clock,
    gates,
    blockers,
    risks: workRisks,
    predictedAt: isoOf(predicted),
    slackDays: slack,
    lateDays,
    freeDaysOwed: freeDays,
    freeDaysValueQar: Math.round(((o.mrc ?? 0) / 30) * freeDays),
    risk,
    riskText: risk === "late" ? `${lateDays || clock.lateDays} working day${(lateDays || clock.lateDays) === 1 ? "" : "s"} late${freeDays ? `: ${freeDays} free days owed (about ${qar(((o.mrc ?? 0) / 30) * freeDays)})` : ""}` : risk === "at_risk" ? (blockers.length ? `At risk: ${blockers.map((b) => b.title.toLowerCase()).join(", ")}` : `At risk: ${slack} working day${slack === 1 ? "" : "s"} to spare`) : risk === "on_track" ? `On track: ${slack} working days to spare` : risk === "delivered" ? "Delivered on time" : "Delivered late",
    nextOwner,
    timeline,
    segments: route,
    route,
    design: design ? { id: design.id, summary: design.summary, missionId: design.missionId ?? null } : null,
    intake: intake ? { channel: intake.channel, from: intake.from, reference: intake.reference ?? null, link: intake.link ?? null, state: intake.state, stateText: intake.stateText, reason: intake.reason ?? null, missionId: intake.missionId ?? null, process: intake.process ?? null } : null,
    chases: chases.filter((c) => c.orderId === o.id).slice(0, 6),
  };
}

/** A journey as a row of the board. */
export const journeyRow = (j) => ({
  id: j.id,
  title: j.title,
  client: j.client,
  clientShort: j.clientShort,
  clientName: j.clientName,
  product: j.product,
  connections: j.connections,
  stage: j.stage,
  gate: j.gate,
  rfsBuilding: j.rfsBuilding,
  clock: j.clock,
  orderedAt: j.orderedAt,
  committedAt: j.committedAt,
  predictedAt: j.predictedAt,
  slackDays: j.slackDays,
  risk: j.risk,
  riskText: j.riskText,
  lateDays: j.lateDays,
  freeDaysOwed: j.freeDaysOwed,
  freeDaysValueQar: j.freeDaysValueQar,
  blockers: j.blockers.map((b) => ({ key: b.key, title: b.title, party: b.party.name, chased: Boolean(b.chased) })),
  nextOwner: { kind: j.nextOwner.kind, name: j.nextOwner.name, role: j.nextOwner.role },
  showcase: j.showcase,
  mrc: j.mrc,
  design: j.design?.id ?? null,
  intake: j.intake ? { channel: j.intake.channel, from: j.intake.from, state: j.intake.state, stateText: j.intake.stateText } : null,
});
const RISK_ORDER = { late: 0, at_risk: 1, on_track: 2, delivered_late: 3, delivered: 4 };

/** The board's figures: open orders by risk and by gate, the free days owed and R5 on the ready-for-service orders. */
export function boardOf(list) {
  const count = (r) => list.filter((j) => j.risk === r).length;
  const rfs = list.filter((j) => j.rfsBuilding);
  return {
    open: list.length,
    onTrack: count("on_track"),
    atRisk: count("at_risk"),
    late: count("late"),
    blocked: list.filter((j) => j.blockers.length).length,
    freeDaysOwed: list.reduce((s, j) => s + j.freeDaysOwed, 0),
    freeDaysValueQar: list.reduce((s, j) => s + j.freeDaysValueQar, 0),
    byGate: Object.fromEntries(GATES.map((g) => [g.key, list.filter((j) => j.gate === g.key).length])),
    r5: { orders: rfs.length, onTime: rfs.filter((j) => j.lateDays === 0 && j.clock.lateDays === 0).length, projected: rfs.length ? round(rfs.filter((j) => j.lateDays === 0 && j.clock.lateDays === 0).length / rfs.length, 3) : null, target: SLA.supplyTarget },
  };
}

// ---------- chasing a blocker ----------
const committedText = (j) => dayText(ms(j.committedAt));
const TEXTS = {
  po: (j) => `Order ${j.id} (${j.title}) is ready to go as soon as we have your signed order form and purchase order. Could you send them, or tell us what is holding them? The committed ready-for-service date of ${committedText(j)} runs from the valid order.`,
  landlord: (j) => `For order ${j.id} we need the building owner's confirmation of riser and roof access for the joint survey at ${j.bEndName}. Could you confirm a date this week, or put us in touch with the facilities manager?`,
  permit: (j) => `QNBN order ${j.id}: our road opening permit for the new duct to ${j.bEndName} is still in review. Please confirm its status, the reference and the expected approval date: the client's committed date is ${committedText(j)}.`,
  kahramaa: (j) => `QNBN order ${j.id}: we have applied for your no-objection to dig near your cables on the way to ${j.bEndName}. Please confirm its status and whether you need a joint site visit.`,
  civil: (j) => `QNBN order ${j.id}: please confirm the crew and the night lane closure for the trenchless crossing on the route to ${j.bEndName}, with the date and your traffic management plan reference.`,
  splicing: (j) => `QNBN order ${j.id}: we need a fusion-splicing team for ${j.fibres} fibres and the bidirectional OTDR acceptance test on the ${j.aEndName} to ${j.bEndName} route. What is your earliest slot? The committed date is ${committedText(j)}.`,
  plant: (j) => `For order ${j.id} our splicing team needs QatarEnergy's work permit and site induction at ${INDUSTRIAL.has(j.aEnd) ? j.aEndName : j.bEndName}. Could you confirm when they will be issued?`,
  ready: (j) => `Order ${j.id} is ready for the joint acceptance test. Your equipment room and ODF at ${j.bEndName} need to be ready for our engineer: could you confirm a slot? Every working day after ${committedText(j)} counts against the supply date.`,
};

/** Who chases whom about a blocker, by which channel, with what message. */
export function chasePlan(j, b) {
  const party = b.party;
  const channel = b.channel === "a2a" && party.partner ? "a2a" : party.contact ? "email" : "log";
  const contact = party.contact ?? (party.kind === "client" ? WHO.noor.contact : null);
  return {
    orderId: j.id,
    clientName: j.clientName,
    blocker: b.key,
    agent: b.chaser.name,
    agentRole: b.chaser.role,
    agentKey: b.chaser.key ?? null,
    channel: channel === "log" && contact ? "email" : channel,
    partner: channel === "a2a" ? party.partner : null,
    contact,
    to: party.contact || channel === "a2a" ? party.name : contact === WHO.noor.contact ? `${WHO.noor.name} (for ${party.name})` : party.name,
    subject: `QNBN order ${j.id}: ${b.title}`,
    text: TEXTS[b.key](j),
    committed: committedText(j),
  };
}

const firstName = (name) => String(name ?? "").replace(/^(Eng\.|Dr\.)\s+/, "").split(/\s+/)[0] || "there";
async function agentKeyOf(name, fallback) {
  try {
    const { AGENTS } = await import("../personas.js");
    return Object.values(AGENTS).find((a) => a.name === name)?.key ?? fallback;
  } catch {
    return fallback;
  }
}

/** Sends a chase: over A2A to a partner's agent, else by email to the person; degrades to a logged message. */
async function deliver(plan, by) {
  let note = null;
  if (plan.channel === "a2a" && plan.partner) {
    try {
      const { agentMesh } = await import("../agent-mesh.js");
      const r = await agentMesh.send({ partner: plan.partner, text: plan.text, data: { order: plan.orderId, blocker: plan.blocker }, from: await agentKeyOf(plan.agent, plan.agentKey), by, purpose: "request" });
      return { status: "answered", reply: clip(r.reply, 600), ref: r.exchange?.id ?? null, detail: `${plan.agent} asked ${plan.to} over A2A` };
    } catch (error) {
      note = `${plan.to} did not answer over A2A (${clip(error.message, 120)})`;
      if (!plan.contact) return { status: "recorded", reply: null, ref: null, detail: `${note}: the request is kept for the duty NOC manager` };
    }
  }
  if (plan.contact) {
    try {
      const [{ mailer }, { CONTACTS }] = await Promise.all([import("../mailer.js"), import("../personas.js")]);
      const c = CONTACTS[plan.contact];
      if (!c) return { status: "recorded", reply: null, ref: null, detail: `${note ? `${note}; ` : ""}no contact ${plan.contact} on file: the message is kept in the app` };
      const e = await mailer.send({ agentKey: await agentKeyOf(plan.agent, plan.agentKey), to: { key: c.key, name: c.name, role: c.role, email: c.email, realEmail: c.realEmail }, kind: "designed", subject: plan.subject, heading: plan.subject, subheading: `${plan.clientName} · order ${plan.orderId}`, blocks: [{ type: "paragraph", text: `Dear ${firstName(c.name)},` }, { type: "paragraph", text: plan.text }, { type: "facts", rows: [["Order", plan.orderId], ["Client", plan.clientName], ["Committed date", plan.committed]] }, { type: "paragraph", text: `${plan.agent}, ${plan.agentRole}, QNBN` }] });
      const ok = ["sent", "queued"].includes(e?.status);
      return { status: ok ? "sent" : "recorded", reply: null, ref: e?.id ?? null, detail: `${note ? `${note}; ` : ""}${ok ? `emailed ${c.name}${e.status === "queued" ? " (in the outbox)" : ""}` : `email kept in the outbox (${e?.reason ?? e?.status ?? "not sent"})`}` };
    } catch (error) {
      return { status: "recorded", reply: null, ref: null, detail: `${note ? `${note}; ` : ""}the email could not be sent (${clip(error.message, 120)}): kept for the duty NOC manager` };
    }
  }
  return { status: "recorded", reply: null, ref: null, detail: note ?? "Nobody to message on file: the chase is logged for the duty NOC manager" };
}

// ---------- the service ----------
class OrderJourneyService {
  events = new EventEmitter();
  #chases = [];
  #write = null;
  // The order intake's view of an order that came in through it (server/order-intake.js), by order ID.
  #intake = () => null;

  /** The order intake tells each journey where its order came from and where its process stands. */
  useIntake(of) {
    this.#intake = typeof of === "function" ? of : () => null;
  }

  #intakeOf(id) {
    try {
      return this.#intake(id) ?? null;
    } catch {
      return null;
    }
  }

  #save() {
    this.#write ??= writeQueue(nocFile("order-journey"), "noc-order-journey");
    return this.#write(JSON.stringify({ version: 1, chases: this.#chases }));
  }

  async load() {
    const data = await readJson(nocFile("order-journey"));
    if (data?.version === 1) this.#chases = (data.chases ?? []).slice(0, MAX_CHASES);
  }

  start() {}

  async reset() {
    this.#chases = [];
    await this.#save();
    this.events.emit("change", { type: "reset" });
  }

  chases() {
    return this.#chases;
  }

  /** The records a journey reads, once for many orders. */
  #context() {
    let jobs = [];
    let works = [];
    let paths = new Map();
    try {
      jobs = qnbn.jobs({ days: 120 });
    } catch {
      jobs = [];
    }
    try {
      works = qnbn.permits().filter((p) => p.state !== "closed");
    } catch {
      works = [];
    }
    try {
      paths = new Map(qnbn.services({ status: "pending", limit: 5000 }).items.map((s) => [s.id, s.path ?? []]));
    } catch {
      paths = new Map();
    }
    return { jobs, works, paths };
  }

  #journey(o, ctx, now) {
    return journeyOf(o, { now, jobs: ctx.jobs, works: ctx.works, chases: this.#chases, design: connections.byOrder(o.id), segments: ctx.paths.get(o.service) ?? o.feasibility?.route?.segments ?? null, intake: this.#intakeOf(o.id) });
  }

  /** Every open order's journey, the most urgent first, with the board's figures. */
  board({ now = Date.now() } = {}) {
    const ctx = this.#context();
    const list = qnbn.orders({ status: "open", limit: 1000 }).items.map((o) => this.#journey(o, ctx, now));
    list.sort((x, y) => RISK_ORDER[x.risk] - RISK_ORDER[y.risk] || x.slackDays - y.slackDays || x.id.localeCompare(y.id));
    let qos = null;
    try {
      qos = qnbn.qos().r5;
    } catch {
      qos = null;
    }
    return { at: new Date(now).toISOString(), kpis: { ...boardOf(list), qos }, gates: GATES.map(({ key, label }) => ({ key, label })), orders: list.map(journeyRow) };
  }

  /** One order's journey (open or completed). */
  journey(id, { now = Date.now() } = {}) {
    const o = qnbn.order(String(id ?? "").trim().toUpperCase());
    if (!o) throw fail(404, `No order ${clip(id, 20)}`);
    return this.#journey(o, this.#context(), now);
  }

  /** The right agent messages the right party about what blocks the order; the chase is logged either way. */
  async chase(id, { blocker = null, by = null, send = null } = {}) {
    const j = this.journey(id);
    if (j.status !== "open") throw fail(409, `${j.id} is ${j.status}: nothing to chase`);
    const b = j.blockers.find((x) => x.key === blocker) ?? (blocker ? null : j.blockers[0]);
    if (!b) throw fail(blocker ? 404 : 409, blocker ? `${j.id} is not blocked by ${clip(blocker, 30)}` : `Nothing is blocking ${j.id}: it is ${j.riskText.toLowerCase()}`);
    const plan = chasePlan(j, b);
    let outcome;
    try {
      outcome = await (send ?? ((p) => deliver(p, by)))(plan);
    } catch (error) {
      outcome = { status: "recorded", reply: null, ref: null, detail: `Not delivered (${clip(error.message, 140)}): kept for the duty NOC manager` };
    }
    const entry = { id: `CH-${randomBytes(3).toString("hex").toUpperCase()}`, at: new Date().toISOString(), by, orderId: j.id, blocker: b.key, agent: plan.agent, to: plan.to, channel: plan.channel, text: plan.text, status: outcome.status ?? "recorded", reply: outcome.reply ?? null, ref: outcome.ref ?? null, detail: outcome.detail ?? null };
    this.#chases = [entry, ...this.#chases].slice(0, MAX_CHASES);
    await this.#save();
    this.events.emit("change", { type: "chased", orderId: j.id });
    return { chase: entry, journey: this.journey(j.id) };
  }

  /** Moves the order to a stage, or on to the next (QNBN's records); at Handover the service goes live. */
  async advance(id, { stage = null, by = null } = {}) {
    const o = qnbn.order(String(id ?? "").trim().toUpperCase());
    if (!o) throw fail(404, `No order ${clip(id, 20)}`);
    if (o.status !== "open") throw fail(409, `${o.id} is ${o.status}`);
    if (stage && !flowOf(o).includes(stage)) throw fail(400, `${stage} is not a stage of ${o.id} (${flowOf(o).join(", ")})`);
    await qnbn.advanceOrder(o.id, { stage, by });
    this.events.emit("change", { type: "advanced", orderId: o.id });
    return this.journey(o.id);
  }
}

export const orderJourney = new OrderJourneyService();