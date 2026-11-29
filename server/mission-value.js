import { settings } from "./settings.js";

/**
 * What the agents' work is worth, in QAR, by one set of rules on the expected basis (realistic, neither the most cautious
 * nor the top of the range): the rates and assumptions, the value of one mission, and what each kind of AI warning
 * would have cost. Every rate, time, cost and assumption is the organisation's to set in Admin › AI value & ROI (the
 * "value.ledger" settings below, whose defaults are the product's reference figures), and every value is worked out
 * from the figures saved at that moment. Otherwise pure (no app state), so the value ledger, the CRM operations, Agent
 * operations and the autopilot all value the same work the same way.
 */

export const VALUE_LEDGER = "value.ledger";
/** What "Whose numbers these are" says until an organisation enters its own. */
export const REFERENCE_SOURCE = "The product's reference figures";
/** The words every value screen uses for where its figures come from. */
export const sourceNote = (own, source = "") => (own ? `Your organisation's figures${source && source !== REFERENCE_SOURCE ? ` (${source})` : ""}, set in Admin › AI value & ROI` : "Reference figures: set your organisation's own in Admin › AI value & ROI");

/** What the agents did, in words, per mission type (the staff time lines of the value breakdown). */
export const MISSION_WORK = {
  guest_request: "Guest requests arranged end to end",
  maintenance: "Room repairs dispatched and followed up",
  airport_transfer: "Airport transfers booked with the partner",
  late_checkout: "Overdue check-outs settled",
  late_arrival: "Overdue arrivals followed up",
  it_incident: "Guest Wi-Fi problems fixed",
  waitlist_offer: "Released rooms offered to the waitlist",
  staff_cover: "Short-staffed shifts covered",
  facility_maintenance: "Repairs organised from AI warnings",
  custom: "Designed processes run",
  rate_change: "Rate changes made and confirmed",
  frontier_medical: "Doctors brought onto guests' calls",
  frontier_group: "Stranded groups housed and flown home",
  frontier_occasion: "Special occasions arranged with partners",
};
const MISSIONS = Object.entries(MISSION_WORK).map(([value, label]) => ({ value, label }));

// ---- the product's reference figures: the defaults of the value model ----

// Staff time a mission would take by hand (minutes): every call, message, re-keying and follow-up across the people involved.
const REFERENCE_MINUTES = { maintenance: 40, airport_transfer: 45, late_arrival: 30, late_checkout: 25, waitlist_offer: 35, guest_request: 25, it_incident: 40, staff_cover: 90, facility_maintenance: 60, custom: 30, rate_change: 20, frontier_medical: 90, frontier_group: 240, frontier_occasion: 150 };

// The Azure services one hotel runs on, for a year at list prices (USD): paid whatever the agents do, so the value
// ledger subtracts them every day. With the AI's usage (call minutes and model tokens) they are the hotel's Azure bill.
const REFERENCE_PLATFORM = [
  { key: "fabric", label: "Microsoft Fabric capacity (F8)", usd: 12_600 },
  { key: "sql", label: "Azure SQL Database (4 vCores)", usd: 8_800 },
  { key: "search", label: "Azure AI Search (Standard, 2 replicas)", usd: 5_900 },
  { key: "apps", label: "Azure Container Apps (always on)", usd: 5_400 },
  { key: "speech", label: "Azure AI Speech, Document Intelligence and Face", usd: 6_000 },
  { key: "messaging", label: "Communication Services numbers and messaging", usd: 6_000 },
  { key: "ops", label: "Monitoring, storage, private networking and Key Vault", usd: 4_200 },
];
const PLATFORM_KEY = Object.fromEntries(REFERENCE_PLATFORM.map((p) => [p.label, p.key]));

const CHILLER = { failure: 52_000, fix: 6_800, failureWhy: "an emergency bearing replacement, a third of the cooling lost on a hot afternoon and guest compensation", fixWhy: "the planned bearing kit and alignment" };
const LIFT = { fix: 1_450, failureWhy: "an emergency call-out, a lift out of service at the evening peak and the repair", fixWhy: "the planned door roller set" };
const WIFI = { fix: 0, failureWhy: "guest compensation and conference credits", fixWhy: "a remote channel re-plan" };

// Each kind of AI warning (by detection id): what a breakdown would have cost and what the planned fix cost (QAR). The
// figures are the AI's own estimates for today's detections and the record's typical estimate for earlier ones.
const REFERENCE_WARNINGS = {
  "chiller-1-bearing": { label: "Chiller 1 bearing wearing out", ...CHILLER },
  "chiller-2-bearing": { label: "Chiller 2 bearing wearing out", ...CHILLER },
  "chiller-3-bearing": { label: "Chiller 3 bearing running hot", ...CHILLER, failure: 43_800 },
  "diesel-autonomy": { label: "Diesel reserve below the 24-hour policy", failure: 9_600, fix: 0, failureWhy: "a weekend emergency fuel delivery", fixWhy: "fuel on the supplier's normal same-day slot (the fuel itself was needed anyway)" },
  "riser-leak": { label: "Leak on a water riser", failure: 15_900, fix: 0, failureWhy: "QAR 3,900 a month of water and about QAR 12,000 of ceiling repairs and rooms out of order", fixWhy: "the hotel's own plumber" },
  "lift-3-door": { label: "Lift 3 door operator wearing out", ...LIFT, failure: 9_950 },
  "lift-door": { label: "Lift door operator wearing out", ...LIFT, failure: 8_950 },
  "wifi-floor8": { label: "Wi-Fi congestion on a guest floor", ...WIFI, failure: 4_200 },
  "wifi-congestion": { label: "Wi-Fi congestion on a conference floor", ...WIFI, failure: 4_000 },
  "kitchen-cr1": { label: "Kitchen cold room above 5 °C, door left open", failure: 11_500, fix: 0, failureWhy: "the stock in the cold room thrown away", fixWhy: "a colleague closing the door" },
  "kitchen-cr2": { label: "Cold room compressor short-cycling", failure: 9_900, fix: 900, failureWhy: "a compressor failure and the stock lost", fixWhy: "a planned refrigeration service" },
  "pool-ph": { label: "Pool water chemistry drifting", failure: 1_600, fix: 0, failureWhy: "the pool closed for re-treatment and guest complaints", fixWhy: "the dosing adjusted" },
  "tower-fan": { label: "Cooling tower fan belt slipping", failure: 7_100, fix: 600, failureWhy: "a fan failure: emergency repair and less cooling", fixWhy: "a planned belt replacement" },
  "ahu-filter": { label: "Air handler filters clogging", failure: 3_000, fix: 800, failureWhy: "fan energy and comfort complaints", fixWhy: "the filters changed early" },
  "ev-charger": { label: "EV charger failing sessions", failure: 1_200, fix: 0, failureWhy: "refunded charging sessions and complaints", fixWhy: "a remote reset" },
};

// Energy changes the agents applied (by detection id) and the monthly saving the AI estimated (QAR).
const REFERENCE_ENERGY = {
  "energy-setpoint": { label: "Chiller energy cut with a set-point change", monthly: 2_050 },
  "solar-soiling": { label: "Solar panels cleaned", monthly: 1_850 },
};

const DETECTION_ID = { pattern: /^[a-z0-9][a-z0-9_-]*$/, patternHelp: "lower-case letters, digits and dashes, as the AI watch names it" };
const oneIn = (key, label, unit, value, help) => ({ key, label, help, type: "number", min: 1, max: 1000, unit, default: value });

/** Admin › AI value & ROI: every rate, time, cost and assumption the value ledger works its figures out from. */
export const valueSettings = settings.define({
  id: VALUE_LEDGER,
  title: "The value ledger: rates, times and costs",
  area: "AI value & ROI",
  description: "What every “value created” figure is worked out from, in every edition: AI value today, the year, Agent operations and “How it is calculated”. The defaults are the product's reference figures: enter the organisation's own and every figure and explanation follows at once.",
  editions: null,
  read: "role",
  fields: [
    { key: "source", label: "Whose numbers these are", help: "Shown with the value figures and in “How it is calculated”, for example “Finance, FY2026 budget”.", type: "text", max: 80, required: true, placeholder: "Finance, FY2026 budget", default: REFERENCE_SOURCE },
    { key: "staffRatePerHour", label: "Staff cost", help: "A colleague's loaded cost for an hour: pay, housing, transport and benefits (the reference QAR 90 is a five-star hotel colleague's). Every minute the agents return is valued at it.", type: "number", min: 1, max: 5000, unit: "QAR an hour", default: 90 },
    { key: "minutesPerConversation", label: "A conversation the AI handles", help: "A colleague's time one AI conversation replaces: answer, look up the booking, act and log it.", type: "number", min: 0, max: 240, unit: "min", default: 8 },
    { key: "minutesPerSelfCheckIn", label: "A passport self check-in", help: "The front-desk time a self check-in replaces: passport, registration card, payment and key.", type: "number", min: 0, max: 240, unit: "min", default: 8 },
    {
      key: "missionMinutes",
      label: "A mission done by hand",
      help: "The people's time a completed mission replaces: every call, message, re-keying and follow-up across the people involved.",
      type: "list",
      unique: "mission",
      max: 40,
      addLabel: "Add a kind of mission",
      fields: [
        { key: "mission", label: "Mission", type: "select", options: MISSIONS, default: "custom" },
        { key: "minutes", label: "Minutes", type: "number", min: 0, max: 2880, default: 30 },
      ],
      default: Object.entries(REFERENCE_MINUTES).map(([mission, minutes]) => ({ mission, minutes })),
    },
    { key: "otherMissionMinutes", label: "Any other mission", help: "A completed mission of a kind not listed above.", type: "number", min: 0, max: 2880, unit: "min", default: 15 },
    { key: "hoursPerFullTimeRole", label: "A full-time role", help: "A colleague's working year (in Qatar: 48 hours a week, less annual leave and public holidays): the full-scale projection counts the hours it frees in full-time roles.", type: "number", min: 100, max: 4000, unit: "hours a year", default: 2_300 },
    { key: "aiCostPerCallMinute", label: "AI voice and the phone line", help: "Voice Live, the AI voices and the phone line, per call minute, blended. The reference QAR 1.20: Azure Communication Services charges $0.30 a minute to Qatar mobiles and $0.23 to landlines, Voice Live about $0.10, and calls coming in less.", type: "number", min: 0, max: 100, step: 0.01, unit: "QAR a minute", default: 1.2 },
    { key: "chatInPerMillion", label: "AI model input", help: "The GPT model's input tokens.", type: "number", min: 0, max: 10_000, step: 0.01, unit: "QAR per million tokens", default: 4.6 },
    { key: "chatOutPerMillion", label: "AI model output", help: "The GPT model's output tokens.", type: "number", min: 0, max: 10_000, step: 0.01, unit: "QAR per million tokens", default: 36.4 },
    { key: "embeddingsPerMillion", label: "Embeddings", help: "The knowledge searches the app measures today.", type: "number", min: 0, max: 10_000, step: 0.01, unit: "QAR per million tokens", default: 0.07 },
    { key: "tokensIn", label: "Model input per conversation or mission", help: "The AI model work one conversation or mission takes, generously: its cost is rounded up to 10 dirhams.", type: "number", integer: true, min: 0, max: 10_000_000, unit: "tokens", default: 60_000 },
    { key: "tokensOut", label: "Model output per conversation or mission", type: "number", integer: true, min: 0, max: 10_000_000, unit: "tokens", default: 6_000 },
    {
      key: "platform",
      label: "The Azure platform, a year",
      help: "Paid every day whatever the agents do (list prices by default): a day's share is subtracted from the value.",
      type: "list",
      unique: "service",
      max: 20,
      addLabel: "Add a service",
      fields: [
        { key: "service", label: "Service", type: "text", max: 80, required: true, default: "Another Azure service" },
        { key: "usd", label: "USD a year", type: "number", min: 0, max: 100_000_000, default: 0 },
      ],
      default: REFERENCE_PLATFORM.map((p) => ({ service: p.label, usd: p.usd })),
    },
    { key: "qarPerUsd", label: "QAR to the US dollar", help: "Turns the dollar prices into riyals (the Qatari riyal's peg).", type: "number", min: 0.01, max: 1000, step: 0.01, unit: "QAR", default: 3.64 },
    oneIn("breakdownOneIn", "Breakdowns: 1 in every … equipment warnings", "warnings", 2, "The AI's equipment warnings counted as a breakdown avoided, less the whole planned fix: 2 is 1 in 2 (50%), 1 counts every warning, 2.5 is 40%."),
    oneIn("noShowOneIn", "No-shows: 1 in every … overdue arrivals", "arrivals", 3, "Overdue arrivals the agents followed up who turned out to be no-shows, charged the first night under the guarantee policy (Platinum members never are)."),
    { key: "lateCheckoutFee", label: "Late check-out until 14:00", help: "The lowest late check-out fee: what the record's postings charge.", type: "number", min: 0, max: 100_000, unit: "QAR", default: 150 },
    oneIn("lateUntil18OneIn", "Until 18:00: 1 in every … late check-outs", "check-outs", 3, "Late check-outs that take the 18:00 option; the rest leave by 14:00."),
    { key: "lateUntil18RatePct", label: "Late check-out until 18:00", help: "Its fee, as a share of the nightly rate.", type: "number", min: 0, max: 100, unit: "% of the nightly rate", default: 50 },
    oneIn("extrasOneIn", "Sales: 1 in every … extras the agents booked", "extras", 3, "Of the dining, spa and laundry the agents booked to guests' bills, the ones the hotel would not have sold without them: an offer at the right moment, a request answered at 2 a.m."),
    { key: "partnerMarginPct", label: "Margin on partner services", help: "What the hotel keeps on a partner's service it sells to a guest: a car, a dhow, a florist, a photographer.", type: "number", min: 0, max: 100, unit: "%", default: 15 },
    { key: "agencyShiftPremium", label: "An agency worker for a shift", help: "What an agency worker costs for one shift on top of the hotel's own standby colleague.", type: "number", min: 0, max: 100_000, unit: "QAR extra", default: 600 },
    { key: "goodwillCost", label: "A goodwill gesture", help: "For a guest problem left to the usual chase: a dining credit, a room move or part of a night.", type: "number", min: 0, max: 100_000, unit: "QAR", default: 600 },
    {
      key: "goodwill",
      label: "Problems that end in a goodwill gesture",
      help: "How often the usual chase of each kind of problem ends in one: 5 is 1 in 5.",
      type: "list",
      unique: "mission",
      max: 20,
      addLabel: "Add a kind of problem",
      fields: [
        { key: "mission", label: "Mission", type: "select", options: MISSIONS, default: "guest_request" },
        { key: "oneIn", label: "1 in every …", type: "number", min: 1, max: 1000, default: 10 },
      ],
      default: [
        { mission: "maintenance", oneIn: 5 },
        { mission: "it_incident", oneIn: 10 },
        { mission: "guest_request", oneIn: 10 },
      ],
    },
    {
      key: "warnings",
      label: "Equipment warnings: a breakdown and its fix",
      help: "What a breakdown each kind of AI warning foresees would cost, and the planned fix (QAR). A kind not listed is valued at the AI's own estimate.",
      type: "list",
      unique: "id",
      max: 60,
      addLabel: "Add a kind of warning",
      fields: [
        { key: "id", label: "Detection", type: "text", max: 60, required: true, locked: true, ...DETECTION_ID, default: "new-warning" },
        { key: "label", label: "Warning", type: "text", max: 100, required: true, default: "A new kind of warning" },
        { key: "failure", label: "Breakdown (QAR)", type: "number", min: 0, max: 100_000_000, default: 0 },
        { key: "fix", label: "Planned fix (QAR)", type: "number", min: 0, max: 100_000_000, default: 0 },
      ],
      default: Object.entries(REFERENCE_WARNINGS).map(([id, w]) => ({ id, label: w.label, failure: w.failure, fix: w.fix })),
    },
    {
      key: "energy",
      label: "Energy changes: the saving a month",
      help: "One day of the monthly saving is counted each time the agents apply the change (QAR).",
      type: "list",
      unique: "id",
      max: 40,
      addLabel: "Add an energy change",
      fields: [
        { key: "id", label: "Detection", type: "text", max: 60, required: true, locked: true, ...DETECTION_ID, default: "new-energy-change" },
        { key: "label", label: "Change", type: "text", max: 100, required: true, default: "A new energy change" },
        { key: "monthly", label: "A month (QAR)", type: "number", min: 0, max: 100_000_000, default: 0 },
      ],
      default: Object.entries(REFERENCE_ENERGY).map(([id, e]) => ({ id, label: e.label, monthly: e.monthly })),
    },
    { key: "conversationsPerOccupiedRoom", label: "At full scale: AI conversations per occupied room", help: "The projection's one assumption, with every guest contact going through the agents (2 is the bottom of the 2 to 5 guest contacts a luxury hotel handles).", type: "number", min: 0.1, max: 50, step: 0.1, unit: "a day", default: 2 },
  ],
});

// ---- the value model as it stands: worked out from the saved figures once per change ----

const OWN_ESTIMATE = "the organisation's own estimate";
const byKey = (entries) => Object.assign(Object.create(null), Object.fromEntries(entries));
const freeze = (x) => {
  if (x && typeof x === "object" && !Object.isFrozen(x)) {
    for (const v of Object.values(x)) freeze(v);
    Object.freeze(x);
  }
  return x;
};

/** Whose figures a group of the value model holds: { group, title, source, reference, changed, note }. */
export function inputsOf(id, values = settings.get(id)) {
  const group = settings.group(id);
  const changed = group.fields.filter((f) => JSON.stringify(values[f.key]) !== JSON.stringify(f.default)).map((f) => f.key);
  const source = String(values.source ?? "").trim();
  return { group: id, title: group.title, source, reference: !changed.length, changed, note: sourceNote(changed.length > 0, source) };
}

function derive(v) {
  const inputs = inputsOf(VALUE_LEDGER, v);
  const rates = { staffRatePerHour: v.staffRatePerHour, minutesPerConversation: v.minutesPerConversation, minutesPerSelfCheckIn: v.minutesPerSelfCheckIn, hoursPerFullTimeRole: v.hoursPerFullTimeRole, aiCostPerCallMinute: v.aiCostPerCallMinute, chatInPerMillion: v.chatInPerMillion, chatOutPerMillion: v.chatOutPerMillion, embeddingsPerMillion: v.embeddingsPerMillion };
  const tokensPerTask = { input: v.tokensIn, output: v.tokensOut };
  const platform = v.platform.map((p) => ({ key: PLATFORM_KEY[p.service] ?? (p.service.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "service"), label: p.service, usd: p.usd }));
  const platformUsdPerYear = platform.reduce((sum, p) => sum + p.usd, 0);
  // A reference explanation stays only with the reference figure it explains.
  const reference = (kind, id, key, value) => (Object.hasOwn(kind, id) && kind[id][key] === value ? kind[id] : null);
  return freeze({
    rates,
    qarPerUsd: v.qarPerUsd,
    platform,
    platformUsdPerYear,
    platformQarPerDay: (platformUsdPerYear * v.qarPerUsd) / 365,
    assumptions: {
      breakdownChance: 1 / v.breakdownOneIn,
      noShowChance: 1 / v.noShowOneIn,
      lateCheckoutFee: v.lateCheckoutFee,
      lateUntil18Share: 1 / v.lateUntil18OneIn,
      agencyShiftPremium: v.agencyShiftPremium,
      partnerMargin: v.partnerMarginPct / 100,
      extrasShare: 1 / v.extrasOneIn,
      goodwillCost: v.goodwillCost,
      goodwillChance: byKey(v.goodwill.map((g) => [g.mission, 1 / g.oneIn])),
      tokensPerTask,
      lateUntil18RateShare: v.lateUntil18RatePct / 100,
    },
    modelCostPerTask: Math.ceil(((tokensPerTask.input / 1e6) * rates.chatInPerMillion + (tokensPerTask.output / 1e6) * rates.chatOutPerMillion) * 10) / 10,
    staffMinutes: byKey(v.missionMinutes.map((r) => [r.mission, r.minutes])),
    otherMissionMinutes: v.otherMissionMinutes,
    warnings: byKey(v.warnings.map((w) => [w.id, { label: w.label, failure: w.failure, fix: w.fix, failureWhy: reference(REFERENCE_WARNINGS, w.id, "failure", w.failure)?.failureWhy ?? OWN_ESTIMATE, fixWhy: reference(REFERENCE_WARNINGS, w.id, "fix", w.fix)?.fixWhy ?? OWN_ESTIMATE }])),
    energy: byKey(v.energy.map((e) => [e.id, { label: e.label, monthly: e.monthly }])),
    conversationsPerOccupiedRoom: v.conversationsPerOccupiedRoom,
    inputs,
  });
}

let current = null;
/** The value model as it stands (the saved figures over the reference ones), frozen: read it when working a figure out. */
export function valueModel() {
  return (current ??= derive(valueSettings.get()));
}
/** Whose figures the value ledger is working with, as every value screen says it. */
export const valueInputs = () => valueModel().inputs;

// Live views for the modules that read the rules as objects: each read is the figure saved at that moment.
const view = (keys, pick) => Object.freeze(Object.defineProperties({}, Object.fromEntries(keys.map((k) => [k, { enumerable: true, get: () => pick()[k] }]))));
const liveMap = (pick) =>
  new Proxy(
    {},
    {
      get: (target, key) => (typeof key === "string" && key in pick() ? pick()[key] : Reflect.get(target, key)),
      has: (target, key) => (typeof key === "string" && key in pick()) || Reflect.has(target, key),
      ownKeys: () => Object.keys(pick()),
      getOwnPropertyDescriptor: (_target, key) => (typeof key === "string" && key in pick() ? { value: pick()[key], writable: false, enumerable: true, configurable: true } : undefined),
      set: () => false,
      defineProperty: () => false,
      deleteProperty: () => false,
    },
  );

export const RATES = view(["staffRatePerHour", "minutesPerConversation", "minutesPerSelfCheckIn", "hoursPerFullTimeRole", "aiCostPerCallMinute", "chatInPerMillion", "chatOutPerMillion", "embeddingsPerMillion"], () => valueModel().rates);
/** The assumptions behind every value the app shows: change one in Admin › AI value & ROI and every screen follows. */
export const ASSUMPTIONS = view(["breakdownChance", "noShowChance", "lateCheckoutFee", "lateUntil18Share", "agencyShiftPremium", "partnerMargin", "extrasShare", "goodwillCost", "goodwillChance", "tokensPerTask", "lateUntil18RateShare"], () => valueModel().assumptions);
/** Staff time a mission would take by hand (minutes), by mission type. */
export const STAFF_MINUTES = liveMap(() => valueModel().staffMinutes);
/** Each kind of AI warning (by detection id): what a breakdown would have cost and what the planned fix cost (QAR). */
export const WARNINGS = liveMap(() => valueModel().warnings);
/** Energy changes the agents applied (by detection id) and the monthly saving (QAR). */
export const ENERGY = liveMap(() => valueModel().energy);

// The figures other modules read as plain values (the Qatari riyal's peg, the Azure platform, the AI models' cost of
// one conversation or mission): replaced whenever the value model changes.
export let QAR_PER_USD;
export let PLATFORM;
export let PLATFORM_USD_PER_YEAR;
/** The platform's cost for one day, in QAR. */
export let PLATFORM_QAR_PER_DAY;
/** The AI models' cost of one conversation or mission, rounded up to 10 dirhams (QAR 0.4944 → QAR 0.50). */
export let MODEL_COST_PER_TASK;
function publish() {
  ({ qarPerUsd: QAR_PER_USD, platform: PLATFORM, platformUsdPerYear: PLATFORM_USD_PER_YEAR, platformQarPerDay: PLATFORM_QAR_PER_DAY, modelCostPerTask: MODEL_COST_PER_TASK } = valueModel());
}
publish();

const followers = new Set();
/** Calls `listener()` whenever the value model changes: a save, a reset, or the saved figures read when the app starts. */
export const onValueModelChange = (listener) => void followers.add(listener);
settings.on("change", ({ id }) => {
  if (id !== VALUE_LEDGER) return;
  current = null;
  publish();
  for (const listener of followers) listener();
});

/** What one guest-problem mission saves in goodwill gestures (QAR), on average. */
export const goodwillUnit = (type) => {
  const a = valueModel().assumptions;
  return Math.round((a.goodwillChance[type] ?? 0) * a.goodwillCost);
};

/** A warning's value: the chance it would have become a breakdown times what that costs, less the whole planned fix. */
export const warningUnit = (w, chance = valueModel().assumptions.breakdownChance) => Math.round(chance * w.failure - w.fix);
/** An energy change counts one day of its monthly saving. */
export const energyUnit = (e) => Math.round(e.monthly / 30);

/** A live AI insight in the same terms: the catalog's figures, else its own (its estimate is the failure cost less the fix). */
export function insightTerms(insight) {
  const m = valueModel();
  const known = m.warnings[insight.id] ?? m.energy[insight.id];
  if (known) return known;
  if (insight.action?.kind === "optimize") return { label: insight.title, monthly: insight.valueQar ?? 0 };
  // A fuel order is not a cost of acting: the fuel was needed anyway.
  const fix = insight.action?.kind === "service" ? (insight.action.costQar ?? 0) : 0;
  return { label: insight.title, failure: (insight.valueQar ?? 0) + fix, fix };
}

/** "1 in 3", "every" or "25%". */
export function odds(chance) {
  if (chance >= 1) return "every";
  const n = Math.round(1 / chance);
  return Math.abs(n * chance - 1) < 1e-9 ? `1 in ${n}` : `${Math.round(chance * 100)}%`;
}
/** The same before a plural noun: "1 in 3 overdue arrivals", "25% of overdue arrivals", "all overdue arrivals". */
export function oddsOf(chance) {
  const text = odds(chance);
  return text === "every" ? "all" : text.endsWith("%") ? `${text} of` : text;
}

const qar = (n) => `QAR ${Math.round(n).toLocaleString("en-US")}`;

export const CATEGORIES = {
  revenue: "Revenue the agents generated",
  protected: "Revenue protected",
  avoided: "Failures and costs avoided",
  energy: "Energy saved",
  staff: "Staff time returned",
  aicost: "AI and Azure running cost",
};

/** The value of one mission, as ledger items (a completed mission only), by the same rules. */
export function missionValue(w, chance = valueModel().assumptions.breakdownChance) {
  if (w.status !== "completed") return [];
  const m = valueModel();
  const a = m.assumptions;
  const d = w.data ?? {};
  const items = [];
  const base = { missionId: w.id, agent: w.lead, guestId: w.guestId ?? null, at: w.updatedAt };
  if (w.type === "facility_maintenance" && d.insight) {
    const t = insightTerms(d.insight);
    if (t.monthly != null) items.push({ ...base, category: "energy", label: `${d.insight.title} (one day's saving)`, amount: energyUnit(t), basis: `${qar(t.monthly)} a month ÷ 30` });
    else items.push({ ...base, category: "avoided", label: `${d.insight.title} · caught early`, amount: warningUnit(t, chance), basis: `${odds(chance)} × ${qar(t.failure)} if it had broken down − ${qar(t.fix)} planned fix` });
  }
  if (w.type === "late_arrival" && d.noShow?.fee && !d.noShow.waived) items.push({ ...base, category: "protected", label: `No-show charge · ${w.guestName}`, amount: d.noShow.fee, basis: "first night, under the guarantee policy" });
  // Only the night the released room would otherwise have stood empty.
  if (w.type === "waitlist_offer" && d.booking?.total) items.push({ ...base, category: "revenue", label: `Room resold to the waitlist · ${d.entry?.name ?? w.guestName ?? ""}`.trim(), amount: d.offer?.rate ?? d.booking.total, basis: `first night only (the stay is ${qar(d.booking.total)})` });
  if (w.type === "late_checkout" && d.plan?.fee) items.push({ ...base, category: "revenue", label: `Late check-out fee · ${w.guestName}`, amount: d.plan.fee, basis: d.plan.basis ?? "charged per policy" });
  if (w.type === "staff_cover") items.push({ ...base, category: "avoided", label: `Shift covered without an agency${d.filledBy?.name ? ` · ${d.filledBy.name}` : ""}`, amount: a.agencyShiftPremium, basis: "an agency worker's extra cost for one shift" });
  // Only room-nights booked at the approved rate: never a hold or seats not yet confirmed.
  if (w.type === "frontier_group" && d.groupBooking?.total) items.push({ ...base, category: "revenue", label: `Stranded group housed · ${d.request?.company ?? w.guestName ?? "group"}`, amount: d.groupBooking.total, basis: `${d.groupBooking.roomNights} room-night${d.groupBooking.roomNights === 1 ? "" : "s"} at the approved group rate: rooms that would otherwise stand empty tonight` });
  if (w.type === "frontier_occasion" && d.charge?.amount && d.quote?.components) {
    const inHouse = d.quote.components.filter((c) => c.inHouse).reduce((s, c) => s + c.price, 0);
    const partners = d.quote.components.filter((c) => c.partner).reduce((s, c) => s + c.price, 0);
    const margin = Math.round(partners * a.partnerMargin);
    items.push({ ...base, category: "revenue", label: `Special occasion · ${w.guestName ?? "guest"}`, amount: inHouse + margin, basis: `in-house services ${qar(inHouse)} + ${Math.round(a.partnerMargin * 100)}% margin on ${qar(partners)} of partner services` });
  }
  if (d.po?.approval?.rejected && d.po.total) items.push({ ...base, category: "avoided", label: `Spend stopped · ${d.po.number}`, amount: d.po.total, basis: "purchase order rejected" });
  // The hotel resells the partner's car to the guest: its margin, as on every partner service.
  if (w.type === "airport_transfer" && d.po?.total && !d.po.approval?.rejected) items.push({ ...base, category: "revenue", label: `Transfer margin · ${w.guestName ?? "guest"}`, amount: Math.round(d.po.total * a.partnerMargin), basis: `${Math.round(a.partnerMargin * 100)}% of the partner's ${qar(d.po.total)}` });
  // A guest problem fixed in minutes, not left to the usual chase that sometimes ends in a goodwill gesture.
  const goodwill = goodwillUnit(w.type);
  if (goodwill) items.push({ ...base, category: "protected", label: `Guest goodwill kept · ${w.guestName ?? "guest"}`, amount: goodwill, basis: `${odds(a.goodwillChance[w.type])} × a ${qar(a.goodwillCost)} goodwill gesture` });
  const minutes = m.staffMinutes[w.type] ?? m.otherMissionMinutes;
  items.push({ ...base, category: "staff", label: `${w.label}: staff time returned`, amount: (minutes / 60) * m.rates.staffRatePerHour, basis: `${minutes} min at ${qar(m.rates.staffRatePerHour)} an hour` });
  return items.filter((i) => i.amount);
}
