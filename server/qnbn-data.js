// QNBN's business as data, for the Telecommunications edition: the product catalogue at the CRA-approved retail tariffs
// (R-02 End to End Point to Point, R-03 Point to Point 1 fibre, R-05 Cabinet to Cabinet, R-06 Connectivity to National
// Security Equipment), the Service Levels & Service Credits annex (supply within 10 working days for 95% of orders, faults
// repaired within 24 working hours for 90% and 48 for 99%, credits of 5-20% of the monthly charge, extra free days for late
// supply), QNBN's published client list and, generated deterministically for an anchor day, the clients' people, the fibre
// services they rent (routed over the network twin's cables), 90 days of service orders, trouble tickets, major incidents,
// dig permits and field jobs, and 24 months of revenue. The same generator feeds the app, Dynamics 365 and Microsoft Fabric,
// so every record has the same ID everywhere.
// The P2P-2 and CO-CO prices, patching, SLA and credit rules are QNBN's published figures; prices marked `demo`, the
// services, people, tickets and money are demonstration data. A Global Administrator customizes the service levels,
// credits and the working week with its public holidays in Admin › Processes: what is worked out at run time follows
// them, while the generated history keeps the published rules (onDefaultRules).
import { isDemoTenant } from "./demo-tenant.js";
import { trackRestart } from "./platform-config.js";
import { savedValuesSync, settings } from "./settings.js";

export const QNBN_ANCHOR = "2026-11-22";

// ---------- small deterministic helpers ----------
export function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}
export const hash = (text) => [...String(text)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
const toRad = (d) => (d * Math.PI) / 180;
export function km([lat1, lon1], [lat2, lon2]) {
  const a = Math.sin(toRad(lat2 - lat1) / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(toRad(lon2 - lon1) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a));
}
export const round = (n, d = 0) => Math.round(n * 10 ** d) / 10 ** d;
const pick = (rand, list) => list[Math.floor(rand() * list.length) % list.length];
const weighted = (rand, pairs) => {
  const total = pairs.reduce((s, [, w]) => s + w, 0);
  let r = rand() * total;
  for (const [value, w] of pairs) if ((r -= w) <= 0) return value;
  return pairs.at(-1)[0];
};

// ---------- the rules as customized (Admin › Processes) ----------
// Each group's defaults are QNBN's published rules, and every rule is read when something is worked out, so a save
// applies at once. The demonstration history is generated on the published rules: its records, the same in Dynamics 365
// and Fabric, never move when an administrator changes one.
const defaultsOf = (fields) => Object.fromEntries(fields.map((f) => [f.key, structuredClone(f.default)]));
let published = 0;
/** Runs `fn` on QNBN's published rules (the defaults), whatever is customized: how the history is generated. */
export function onDefaultRules(fn) {
  published += 1;
  try {
    return fn();
  } finally {
    published -= 1;
  }
}
/** An object whose `keys` are read from `rules()` each time they are used, beside fixed `values`. */
const liveObject = (rules, keys, values = {}) => Object.freeze(Object.defineProperties({ ...values }, Object.fromEntries(keys.map((key) => [key, { enumerable: true, get: () => rules()[key] }]))));
/** A share as the texts write it: 0.95 → "95%". */
export const percentText = (share) => `${round(share * 100, 1)}%`;
const listText = (items, last = "and") => (items.length > 1 ? `${items.slice(0, -1).join(", ")} ${last} ${items.at(-1)}` : String(items[0] ?? ""));

// ---------- Doha time: QNBN's working days (Sunday to Thursday as published), less the public holidays ----------
export const H = 3_600_000;
export const DAY = 86_400_000;
const OFFSET = 3 * H;
/** Midnight in Doha of a YYYY-MM-DD day, as epoch milliseconds. */
export const dohaMidnight = (day) => Date.parse(`${day}T00:00:00Z`) - OFFSET;
export const dohaDay = (ms) => new Date(ms + OFFSET).toISOString().slice(0, 10);
const nextDohaMidnight = (ms) => {
  const local = ms + OFFSET;
  return local - (((local % DAY) + DAY) % DAY) + DAY - OFFSET;
};
const WEEKDAYS = [
  ["sun", "Sunday"],
  ["mon", "Monday"],
  ["tue", "Tuesday"],
  ["wed", "Wednesday"],
  ["thu", "Thursday"],
  ["fri", "Friday"],
  ["sat", "Saturday"],
];
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
/** Whether a YYYY-MM-DD text is a day of the calendar (2026-02-30 is not). */
function realDay(text) {
  const m = ISO_DATE.exec(text ?? "");
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}
const CALENDAR_FIELDS = [
  { key: "workingDays", label: "Working days", help: "The days QNBN's clocks count: the R5 supply time, repair times in working hours, notice periods and every due date in working days.", type: "tags", options: WEEKDAYS.map(([value, label]) => ({ value, label })), default: ["sun", "mon", "tue", "wed", "thu"] },
  {
    key: "holidays",
    label: "Public holidays",
    help: "Days the clocks skip, like a weekend day: the first day (YYYY-MM-DD), how many days from it, and the holiday's name.",
    type: "list",
    unique: "date",
    max: 200,
    addLabel: "Add a holiday",
    fields: [
      { key: "date", label: "From", type: "text", max: 10, pattern: ISO_DATE, patternHelp: "a date as YYYY-MM-DD", placeholder: "2026-12-18", default: "" },
      { key: "days", label: "Days", type: "number", integer: true, min: 1, max: 14, default: 1 },
      { key: "name", label: "Holiday", type: "text", max: 80, placeholder: "National Day", default: "" },
    ],
    default: [],
  },
];
export const calendarSettings = settings.define({
  id: "process.calendar",
  title: "Working week and public holidays",
  area: "Processes",
  description: "QNBN's working week and the public holidays its clocks skip: the order journey's supply clock and due dates, the connection designer's lead times, fault repair in working hours and the notice periods all count them.",
  editions: ["telecom"],
  read: "role",
  fields: CALENDAR_FIELDS,
  validate(values) {
    const errors = values.workingDays.length ? [] : ["Working days: keep at least one"];
    values.holidays.forEach((h, i) => {
      if (!realDay(h.date)) errors.push(`Public holidays row ${i + 1}: a date that exists, as YYYY-MM-DD`);
    });
    return errors;
  },
});
/** The working week in words: "Sunday to Thursday" (a run of days, wrapping round the week), else the days listed. */
function weekText(days) {
  const names = WEEKDAYS.filter((_, i) => days[i]).map(([, name]) => name);
  if (names.length === 7) return "every day of the week";
  const start = days.findIndex((on, i) => on && !days[(i + 6) % 7]);
  let run = 0;
  while (start >= 0 && run < 7 && days[(start + run) % 7]) run++;
  if (start >= 0 && run === names.length) return run === 1 ? WEEKDAYS[start][1] : `${WEEKDAYS[start][1]} to ${WEEKDAYS[(start + run - 1) % 7][1]}`;
  return listText(names);
}
function calendarOf(values) {
  const days = WEEKDAYS.map(([id]) => values.workingDays.includes(id));
  // Doha days by their number since 1 January 1970.
  const holidays = new Set();
  for (const h of values.holidays) {
    if (!realDay(h.date)) continue;
    const first = Date.parse(`${h.date}T00:00:00Z`) / DAY;
    for (let i = 0; i < (h.days || 1); i++) holidays.add(first + i);
  }
  return { days, holidays, week: weekText(days) };
}
const PUBLISHED_CALENDAR = calendarOf(defaultsOf(CALENDAR_FIELDS));
let calendarNow = null;
const calendar = () => (published ? PUBLISHED_CALENDAR : (calendarNow ??= calendarOf(calendarSettings.get())));
/** Whether this moment falls on a QNBN working day in Doha: a day of the working week and not a public holiday. */
export const isWorkingDay = (ms) => {
  const c = calendar();
  const local = ms + OFFSET;
  return c.days[new Date(local).getUTCDay()] && !c.holidays.has(Math.floor(local / DAY));
};
/** QNBN's working week in words: "Sunday to Thursday". */
export const workingWeek = () => calendar().week;
export function addWorkingHours(ms, hours) {
  let t = ms;
  let left = hours * H;
  for (let guard = 0; left > 0 && guard < 400; guard++) {
    const next = nextDohaMidnight(t);
    if (isWorkingDay(t)) {
      if (next - t >= left) return t + left;
      left -= next - t;
    }
    t = next;
  }
  return t;
}
export function workingHoursBetween(a, b) {
  let sum = 0;
  for (let t = a, guard = 0; t < b && guard < 400; guard++) {
    const next = Math.min(b, nextDohaMidnight(t));
    if (isWorkingDay(t)) sum += next - t;
    t = next;
  }
  return sum / H;
}
export function addWorkingDays(ms, days) {
  let t = ms;
  for (let n = 0, guard = 0; n < days && guard < 400; guard++) {
    t += DAY;
    if (isWorkingDay(t)) n++;
  }
  return t;
}
export function workingDaysBetween(a, b) {
  let n = 0;
  for (let t = a + DAY, guard = 0; t <= b && guard < 400; t += DAY, guard++) if (isWorkingDay(t)) n++;
  return n;
}

// ---------- the Service Levels & Service Credits annex ----------
const PROFILE_IDS = ["Standard", "Enhanced", "Critical"];
const pctField = (key, label, help, value) => ({ key, label, help, type: "number", min: 0, max: 100, step: 0.1, unit: "%", default: value });
const SLA_FIELDS = [
  { key: "r5Days", label: "R5 supply time", help: "Working days from a valid order to ready for service, for a building that is ready for service: the first target counts the orders supplied within it.", type: "number", integer: true, min: 1, max: 60, unit: "working days", default: 10 },
  pctField("r5Target", "R5 target", "The share of those orders supplied within the R5 supply time.", 95),
  { key: "r5Days2", label: "R5 second threshold", help: "The second target counts the orders supplied within this many working days.", type: "number", integer: true, min: 1, max: 120, unit: "working days", default: 15 },
  pctField("r5Target2", "R5 second target", "The share of those orders supplied within the second threshold.", 99),
  { key: "r6Hours", label: "R6 fault repair time", help: "Working hours to repair a fault, on the licence SLA's clock: the first target counts the faults repaired within it.", type: "number", min: 1, max: 240, step: 0.5, unit: "working hours", default: 24 },
  pctField("r6Target", "R6 target", "The share of faults repaired within the R6 fault repair time.", 90),
  { key: "r6Hours2", label: "R6 second threshold", help: "The second target counts the faults repaired within this many working hours.", type: "number", min: 1, max: 480, step: 0.5, unit: "working hours", default: 48 },
  pctField("r6Target2", "R6 second target", "The share of faults repaired within the second threshold.", 99),
  {
    key: "profiles",
    label: "Repair time by SLA profile",
    help: "What each client's SLA profile promises: the repair time, in working hours (QNBN's working week, less the public holidays) or calendar hours. A repair after it earns the service credits below. Standard is the licence SLA, in working hours.",
    type: "list",
    unique: "profile",
    min: 3,
    max: 3,
    fields: [
      { key: "profile", label: "Profile", type: "text", locked: true, max: 20, default: "Standard" },
      { key: "label", label: "Name", type: "text", required: true, max: 60, default: "Standard (licence SLA)" },
      { key: "hours", label: "Repair within", type: "number", min: 0.5, max: 240, step: 0.5, unit: "hours", default: 24 },
      { key: "clock", label: "Counted in", type: "select", options: [{ value: "working", label: "Working hours" }, { value: "calendar", label: "Calendar hours" }], default: "working" },
    ],
    default: [
      { profile: "Standard", label: "Standard (licence SLA)", hours: 24, clock: "working" },
      { profile: "Enhanced", label: "Enhanced (sub-frame agreement)", hours: 12, clock: "calendar" },
      { profile: "Critical", label: "Critical (UGN, health and security)", hours: 6, clock: "calendar" },
    ],
  },
  {
    key: "credits",
    label: "Service credits for a late repair",
    help: "The share of the connection's monthly charge credited when it is restored up to so many hours after its repair time.",
    type: "list",
    unique: "upToHours",
    min: 1,
    max: 12,
    addLabel: "Add a band",
    fields: [
      { key: "upToHours", label: "Up to (hours late)", type: "number", min: 0.25, max: 720, step: 0.25, default: 2 },
      { key: "sharePct", label: "Credit (% of the monthly charge)", type: "number", min: 0, max: 100, step: 0.5, default: 5 },
    ],
    default: [
      { upToHours: 2, sharePct: 5 },
      { upToHours: 4, sharePct: 10 },
      { upToHours: 8, sharePct: 15 },
    ],
  },
  { key: "creditBeyondPct", label: "Credit beyond the last band", help: "The share credited when the repair is later than every band.", type: "number", min: 0, max: 100, step: 0.5, unit: "%", default: 20 },
  {
    key: "lateSupply",
    label: "Free days for late supply",
    help: "Extra days free of charge for an order supplied up to so many working days after its committed date.",
    type: "list",
    unique: "upToDays",
    min: 1,
    max: 15,
    addLabel: "Add a band",
    fields: [
      { key: "upToDays", label: "Up to (working days late)", type: "number", integer: true, min: 1, max: 120, default: 1 },
      { key: "freeDays", label: "Free days", type: "number", integer: true, min: 0, max: 365, default: 5 },
    ],
    default: [
      { upToDays: 1, freeDays: 5 },
      { upToDays: 2, freeDays: 10 },
      { upToDays: 3, freeDays: 15 },
      { upToDays: 4, freeDays: 20 },
      { upToDays: 5, freeDays: 25 },
    ],
  },
  { key: "lateSupplyBeyondDays", label: "Free days beyond the last band", help: "The free days for an order later than every band.", type: "number", integer: true, min: 0, max: 365, unit: "days", default: 30 },
  { key: "source", label: "Where the rules come from", help: "Quoted with the QoS figures in the reports and the AI's answers.", type: "text", max: 300, default: "QNBN Annex: Service Levels & Service Credits; QoS regulations R5 (supply time) and R6 (fault repair time)" },
];
/** Bands sorted by their limit, with nothing smaller after anything bigger (beyond the last band included). */
const climbs = (rows, by, of, beyond) => {
  const sorted = [...rows].sort((a, b) => a[by] - b[by]);
  return sorted.every((r, i) => !i || r[of] >= sorted[i - 1][of]) && beyond >= (sorted.at(-1)?.[of] ?? 0);
};
export const slaSettings = settings.define({
  id: "process.sla",
  title: "Service levels and credits",
  area: "Processes",
  description: "The regulator's quality-of-service measures (R5 supply time, R6 fault repair time) with their targets, the repair time each SLA profile promises, and the service credits and free days QNBN owes when it is late. The QoS figures, the order journey, the war room, the reports and the agents follow them.",
  editions: ["telecom"],
  read: "role",
  fields: SLA_FIELDS,
  validate(v) {
    const errors = [];
    if (v.r5Days2 <= v.r5Days) errors.push(`R5 second threshold: more working days than the R5 supply time (${v.r5Days})`);
    if (v.r5Target2 < v.r5Target) errors.push(`R5 second target: at least the R5 target (${v.r5Target}%)`);
    if (v.r6Hours2 <= v.r6Hours) errors.push(`R6 second threshold: more working hours than the R6 fault repair time (${v.r6Hours})`);
    if (v.r6Target2 < v.r6Target) errors.push(`R6 second target: at least the R6 target (${v.r6Target}%)`);
    const ids = v.profiles.map((p) => p.profile);
    if (PROFILE_IDS.some((id) => !ids.includes(id))) errors.push(`Repair time by SLA profile: QNBN's profiles ${listText(PROFILE_IDS)}, each once`);
    else if (v.profiles.find((p) => p.profile === "Standard").clock !== "working") errors.push("Repair time by SLA profile: Standard is the licence SLA, counted in working hours (R6 is measured on it)");
    if (!climbs(v.credits, "upToHours", "sharePct", v.creditBeyondPct)) errors.push("Service credits: a later repair never earns a smaller credit, beyond the last band included");
    if (!climbs(v.lateSupply, "upToDays", "freeDays", v.lateSupplyBeyondDays)) errors.push("Free days for late supply: a later supply never earns fewer free days, beyond the last band included");
    return errors;
  },
});
const bandsOf = (rows, by, of, scale, beyond) => Object.freeze([...[...rows].sort((a, b) => a[by] - b[by]).map((r) => [r[by], r[of] / scale]), [Infinity, beyond / scale]].map((band) => Object.freeze(band)));
function slaOf(v) {
  const profiles = {};
  for (const id of PROFILE_IDS) {
    const p = v.profiles.find((x) => x.profile === id) ?? SLA_FIELDS.find((f) => f.key === "profiles").default.find((x) => x.profile === id);
    profiles[id] = Object.freeze({ label: p.label, frtHours: p.hours, working: p.clock !== "calendar" });
  }
  return Object.freeze({
    supplyWorkingDays: v.r5Days,
    supplyTarget: v.r5Target / 100,
    supplyWorkingDays2: v.r5Days2,
    supplyTarget2: v.r5Target2 / 100,
    frtWorkingHours: v.r6Hours,
    frtTarget: v.r6Target / 100,
    frtWorkingHours2: v.r6Hours2,
    frtTarget2: v.r6Target2 / 100,
    credits: bandsOf(v.credits, "upToHours", "sharePct", 100, v.creditBeyondPct),
    supplyCompensation: bandsOf(v.lateSupply, "upToDays", "freeDays", 1, v.lateSupplyBeyondDays),
    profiles: Object.freeze(profiles),
    source: v.source,
  });
}
const PUBLISHED_SLA = slaOf(defaultsOf(SLA_FIELDS));
let slaNow = null;
const sla = () => (published ? PUBLISHED_SLA : (slaNow ??= slaOf(slaSettings.get())));
settings.on("change", ({ id }) => {
  if (id === "process.sla") slaNow = null;
  if (id === "process.calendar") calendarNow = null;
});

/**
 * The annex as customized: R5 (supply within `supplyWorkingDays` for `supplyTarget` of the orders, within
 * `supplyWorkingDays2` for `supplyTarget2`), R6 (repair within `frtWorkingHours` for `frtTarget`, `frtWorkingHours2` for
 * `frtTarget2`), `credits` ([hours after the fault repair time, share of the connection's monthly recurring charge
 * credited], the last up to Infinity) and `supplyCompensation` ([working days of supply delay, extra days free of
 * charge]). The tariff's own terms (minimum term, discounts, patching) are fixed.
 */
export const SLA = liveObject(sla, ["supplyWorkingDays", "supplyTarget", "supplyWorkingDays2", "supplyTarget2", "frtWorkingHours", "frtTarget", "frtWorkingHours2", "frtTarget2", "credits", "supplyCompensation", "source"], {
  minimumTermMonths: 3,
  educationDiscount: 0.15,
  disconnectionShare: 0.5,
  patchingQar: 190,
});

/** Fault repair time per SLA profile, as customized: the licence SLA counts working hours; sub-frame agreements count calendar hours as published. */
export const SLA_PROFILES = Object.freeze(Object.fromEntries(PROFILE_IDS.map((id) => [id, liveObject(() => sla().profiles[id], ["label", "frtHours", "working"])])));
/** R5 in a sentence: "R5: 95% of orders within 10 working days of a valid order to a ready-for-service building (Sunday to Thursday)". */
export const r5Rule = () => `R5: ${percentText(SLA.supplyTarget)} of orders within ${SLA.supplyWorkingDays} working days of a valid order to a ready-for-service building (${workingWeek()})`;
/** The free days late supply earns: "5 to 30". */
export function lateSupplyRange() {
  const days = SLA.supplyCompensation.map(([, d]) => d);
  const [lo, hi] = [Math.min(...days), Math.max(...days)];
  return lo === hi ? String(hi) : `${lo} to ${hi}`;
}
/** The service credits in words: { shares: "5, 10, 15 or 20%", hours: "2, 4, 8 or more" } (hours late). */
export function creditBands() {
  const bands = SLA.credits;
  return { shares: `${listText(bands.map(([, s]) => round(s * 100, 1)), "or")}%`, hours: bands.length > 1 ? `${bands.slice(0, -1).map(([h]) => h).join(", ")} or more` : "any" };
}

/** When a fault reported at `openedMs` must be repaired under a profile. */
export const frtDue = (openedMs, profile) => {
  const p = SLA_PROFILES[profile] ?? SLA_PROFILES.Standard;
  return p.working ? addWorkingHours(openedMs, p.frtHours) : openedMs + p.frtHours * H;
};
/** How long a fault took, in the profile's clock (working or calendar hours). */
export const frtHours = (openedMs, restoredMs, profile) => ((SLA_PROFILES[profile] ?? SLA_PROFILES.Standard).working ? workingHoursBetween(openedMs, restoredMs) : (restoredMs - openedMs) / H);
/** The service credit for a connection restored `hoursOver` hours after its fault repair time. */
export function serviceCredit(mrc, hoursOver) {
  if (!(hoursOver > 0)) return { share: 0, amount: 0 };
  const share = SLA.credits.find(([limit]) => hoursOver <= limit)[1];
  return { share, amount: Math.round(mrc * share) };
}
/** Extra free days for an order supplied `delayDays` working days late. */
export const supplyCompensationDays = (delayDays) => (delayDays > 0 ? SLA.supplyCompensation.find(([limit]) => delayDays <= limit)[1] : 0);

// ---------- orders and faults ----------
/** A service order's stages, from the request to the handover (permits and civil works only where the building is not ready). */
export const ORDER_STAGES = ["Received", "Feasibility", "Quoted", "Approved", "Survey", "Permits", "Civil works", "Splicing", "OTDR acceptance", "Handover"];
/** Why fibre fails, in QNBN's fault categories. */
export const CAUSES = {
  excavation: "Third-party excavation",
  civil: "Civil works by a QNBN contractor",
  splice: "Splice or closure failure",
  water: "Water ingress in a splice closure",
  rodent: "Rodent damage in a duct",
  power: "Power at a central office",
  odf: "Patch cord or connector at the ODF",
  customer: "No fault on QNBN's network (client side)",
  planned: "Planned maintenance overrun",
};

// ---------- the product catalogue ----------
// Monthly recurring charges by radial distance band (km); `first` for the first connection on a route, `multi` for more
// connections ordered with it, `later` for connections added on the same route later. `maxKm`: not offered beyond it;
// `minLinks` and `termMonths`: the tariff's minimum order and minimum term.
export const PRODUCTS = {
  "P2P-2": { name: "End to End Point to Point (2 fibres)", family: "Point to Point", tariff: "R-02", nrc: 2100, bands: [5, 10, 20, 30], mrc: { first: [8500, 30400, 42300, 84500], multi: [2750, 9900, 13700, 27500], later: [3400, 12200, 16900, 33800] }, fibres: 2 },
  // R-03: one fibre from the client's site to a QNBN CO/PoP where the client is collocated, up to 5 km radial distance.
  "P2P-1F": { name: "Point to Point, 1 fibre (site to a QNBN CO/PoP)", family: "Point to Point", tariff: "R-03", nrc: 2100, bands: [1.8, 5], mrc: { first: [4100, 6800], multi: [4100, 6800], later: [4100, 6800] }, maxKm: 5, fibres: 1 },
  "CO-CO": { name: "Central Office to Central Office link (2 fibres)", family: "Point to Point", tariff: "R-02", nrc: 3500, bands: [10, 30], mrc: { first: [16900, 50700], multi: [5500, 16500], later: [6800, 20300] }, fibres: 2 },
  MBH: { name: "Mobile backhaul to a cell site (wholesale)", family: "Mobile backhaul", tariff: "Wholesale reference offer", nrc: 1500, bands: [10, 30], mrc: { first: [2400, 3600], multi: [2400, 3600], later: [2400, 3600] }, overBand: 5200, fibres: 2, demo: true },
  // R-05: street cabinet to street cabinet in a ring, for outdoor equipment (CCTV, red-light and radar cameras); the
  // published price table is an image, so the price is the demonstration list's.
  "C2C-2": { name: "Mass Network End to End Cabinet to Cabinet (ring)", family: "Mass network", tariff: "R-05", nrc: 1200, flat: 1450, minLinks: 100, fibres: 2, demo: true },
  // R-06: a sub-ring from one distribution street cabinet through access street cabinets to another, two fibres for the
  // whole sub-ring, priced per link by its length.
  C2NSE: { name: "Connectivity to National Security Equipment (sub-ring)", family: "Mass network", tariff: "R-06", nrc: 2100, bands: [0.1, 0.5, 1], unit: "m", mrc: { first: [330, 990, 1320], multi: [330, 990, 1320], later: [330, 990, 1320] }, maxKm: 1, minLinks: 500, termMonths: 60, fibres: 2 },
  GPON: { name: "GPON wholesale access (per home connected)", family: "Fibre to the home", tariff: "Wholesale reference offer", nrc: 0, perHome: 40, demo: true },
  COLO: { name: "Colocation rack in a QNBN central office", family: "Colocation", tariff: "Colocation", nrc: 5000, flat: 4500, demo: true },
  XC: { name: "Cross-connect in a central office", family: "Colocation", tariff: "R-02 patching", nrc: 190, flat: 150, demo: true },
};

const bandIndex = (bands, distanceKm) => {
  const i = bands.findIndex((b) => distanceKm < b);
  return i === -1 ? bands.length - 1 : i;
};
const distanceText = (km, unit) => (unit === "m" ? `${Math.round(km * 1000).toLocaleString("en-US")} m` : `${km} km`);
const bandLabel = (bands, i, unit) => (i === 0 ? `< ${distanceText(bands[0], unit)}` : `${unit === "m" ? Math.round(bands[i - 1] * 1000).toLocaleString("en-US") : bands[i - 1]} to < ${distanceText(bands[i], unit)}`);

/**
 * A quote at the published tariffs: `product`, radial `distanceKm`, `connections` on the same route (the first at the
 * "first" price, the others at "multi", or "later" when `addedLater`), patch points, the education discount and, for
 * GPON, the homes connected. Over 30 km QNBN needs a project analysis: the quote says so and gives an estimate. A
 * product with a distance limit (P2P-1F up to 5 km, C2NSE links up to 1,000 m) is quoted at its last band and says it
 * is not offered that far (`beyondLimit`).
 */
export function quote({ product, distanceKm = 0, connections = 1, addedLater = false, education = false, homes = 0, patchPoints = null } = {}) {
  const p = typeof product === "string" && Object.hasOwn(PRODUCTS, product) ? PRODUCTS[product] : null;
  if (!p) throw Object.assign(new Error(`Unknown product ${product}`), { status: 400 });
  const n = Math.max(1, Math.round(connections));
  const lines = [];
  let mrc = 0;
  let nrc = 0;
  let projectAnalysis = false;
  let beyondLimit = false;
  let band = null;
  if (p.mrc) {
    const i = bandIndex(p.bands, distanceKm);
    band = bandLabel(p.bands, i, p.unit);
    beyondLimit = p.maxKm != null && distanceKm > p.maxKm;
    projectAnalysis = p.maxKm == null && distanceKm >= p.bands.at(-1);
    const scale = projectAnalysis ? distanceKm / p.bands.at(-1) : 1;
    const first = Math.round((p.overBand && distanceKm >= p.bands.at(-1) ? p.overBand : p.mrc[addedLater ? "later" : "first"][i]) * scale);
    const more = Math.round((p.overBand && distanceKm >= p.bands.at(-1) ? p.overBand : p.mrc[addedLater ? "later" : "multi"][i]) * scale);
    lines.push({ label: `${product} ${addedLater ? "additional connection" : "1st connection"} (${band})`, qty: 1, unit: first, monthly: true });
    if (n > 1) lines.push({ label: `${product} additional connection (${band})`, qty: n - 1, unit: more, monthly: true });
    mrc = first + more * (n - 1);
  } else if (p.perHome) {
    lines.push({ label: `${product} homes connected`, qty: Math.max(0, homes), unit: p.perHome, monthly: true });
    mrc = p.perHome * Math.max(0, homes);
  } else {
    lines.push({ label: `${product} (${p.name})`, qty: n, unit: p.flat, monthly: true });
    mrc = p.flat * n;
  }
  if (p.nrc) {
    lines.push({ label: "Set-up (ordinary provisioning)", qty: n, unit: p.nrc, monthly: false });
    nrc += p.nrc * n;
  }
  const patches = patchPoints ?? (["P2P-2", "P2P-1F", "CO-CO", "MBH"].includes(product) ? 2 * n : product === "XC" ? 0 : n);
  if (patches) {
    lines.push({ label: "Patching (per patch point, patch cable up to 10 m)", qty: patches, unit: SLA.patchingQar, monthly: false });
    nrc += SLA.patchingQar * patches;
  }
  if (education) {
    const off = Math.round(mrc * SLA.educationDiscount);
    lines.push({ label: "Education discount (15%)", qty: 1, unit: -off, monthly: true });
    mrc -= off;
  }
  return {
    product,
    name: p.name,
    tariff: p.tariff,
    demoPrice: Boolean(p.demo),
    distanceKm: round(distanceKm, p.unit === "m" ? 3 : 1),
    band,
    connections: n,
    lines,
    mrc: Math.round(mrc),
    nrc: Math.round(nrc),
    firstYear: Math.round(mrc * 12 + nrc),
    minimumTermMonths: p.termMonths ?? SLA.minimumTermMonths,
    minimumLinks: p.minLinks ?? null,
    projectAnalysis,
    beyondLimit,
    supply: `${SLA.supplyWorkingDays} working days for a ready-for-service building (${percentText(SLA.supplyTarget)} of orders); otherwise the date agreed after the survey`,
    notes: [
      projectAnalysis ? "Over 30 km QNBN requires a specific project analysis: the price shown is an estimate." : null,
      beyondLimit ? (product === "P2P-1F" ? "P2P-1F is offered up to 5 km radial distance, to a QNBN CO/PoP where the client is collocated: this route needs P2P-2." : `Not offered beyond ${distanceText(p.maxKm, p.unit)}: QNBN studies it as a project.`) : null,
      p.minLinks ? `Ordered in batches of at least ${p.minLinks} links${p.termMonths ? `, for at least ${p.termMonths / 12} years (ending early pays the remaining charges)` : ""}.` : null,
      p.demo ? "Price from the demonstration price list." : `Price from QNBN's CRA-approved tariff ${p.tariff}.`,
      "Civil works beyond the ordinary set-up are quoted separately.",
    ].filter(Boolean),
  };
}
// ---------- the clients (QNBN's published client list) ----------
export const SECTORS = ["Telecom operators", "Government & security", "Health", "Education", "Energy", "Finance", "Media & broadcast", "Real estate & hospitality", "Cloud & data centres", "Transport & customs", "Events & venues", "Utilities"];
const GOV = ["CO-WB", "CO-MS", "POP-KAT", "POP-DUH", "POP-MKH", "POP-SADD", "POP-OAP", "CO-RY", "POP-GHR", "CO-LS"];
const METRO = ["POP-KAT", "POP-GHR", "POP-DUH", "POP-MKH", "POP-SADD", "POP-OAP", "POP-ABH", "POP-UMS", "POP-WKR", "POP-BRW", "CO-LS", "CO-RY", "CO-WK", "POP-QF", "POP-PRL"];
const NATION = [...METRO, "POP-UMA", "POP-SIM", "CO-KH", "POP-FWT", "POP-GWR", "POP-ZBR", "POP-JML", "POP-ZKR", "POP-ANK", "POP-SH", "POP-DK", "POP-MSD", "POP-RW", "POP-SLN"];
const VENUES = ["SITE-LST", "SITE-ABS", "SITE-AJS", "SITE-EDS", "SITE-THM", "SITE-ABA", "SITE-KIS", "SITE-DECC"];
const BANKS = ["CO-WB", "CO-MS", "POP-KAT", "POP-SADD", "POP-PRL", "DC-DS", "CO-LS"];
// [id, name, short, sector, type, contact key, SLA profile, client since, domain, endpoint sites, { product: services }, education]
// ---------- the test contacts in the starting records (Admin › Organisation) ----------
// The starting records' outside people (every client's representatives, the partners, the vendors) are reached at one
// test email and phone, and QNBN's own people at their mailboxes (by the telecom pack's contact keys: what the agents send
// a colleague reaches that colleague, and their Microsoft 365 account is who they are in Teams and on the human-in-the-
// loop ladders). The demonstration's are its own tenant's alone (server/demo-tenant.js): any other tenant, a customer's
// deployment, starts with none, so no starting record is emailed, called or written into Dynamics 365 with an address
// until an administrator sets a test contact. The edition's contacts, the duty rota and the generated records take them as
// the app starts: a change applies when it restarts.
const REACH_ID = "organisation.reach";
const E164 = /^\+[1-9]\d{6,14}$/;
const EMAIL = /^[^\s@<>()",;:]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
const DEMO_REACH = { clientEmail: "demo.contact@demo.example", clientPhone: "+97455572293" };
const DEMO_STAFF = [
  ["c_noc_manager", "Duty NOC manager", "mariam.alsulaiti@demo.example"],
  ["c_account_manager", "Key account manager", "noor.aljaber@demo.example"],
  ["c_duty_engineer", "Duty field engineer", "khalid.almarri@demo.example"],
  ["c_standby_engineer", "Standby field engineer", "anil.kumar@demo.example"],
  ["c_procurement", "Procurement and contracts manager", "latifa.almohannadi@demo.example"],
  ["c_regulatory", "Regulatory affairs manager", "hessa.alkubaisi@demo.example"],
  ["c_soc_analyst", "SOC shift lead", "daniel.okoye@demo.example"],
  ["c_co_facilities", "Central office facilities manager", "peter.mwangi@demo.example"],
];
const demoReach = isDemoTenant();
const MAILBOX = { type: "text", max: 254, pattern: EMAIL, patternHelp: "an email address" };
const REACH_FIELDS = [
  { key: "clientEmail", label: "Test email for clients, partners and vendors", ...MAILBOX, placeholder: "test.contacts@contoso.com", help: "Every starting client representative, partner and vendor contact is emailed here, and Dynamics 365 records it on them. Empty: their emails are previews (or go to the inbox for people without an address, Communications › Email) and Dynamics 365 gets no email for them.", default: demoReach ? DEMO_REACH.clientEmail : "" },
  { key: "clientPhone", label: "Test phone for clients, partners and vendors", type: "text", max: 16, pattern: E164, patternHelp: "an international number in E.164 form, e.g. +97444001234", placeholder: "+97444001234", help: "Their calls ring this number and Dynamics 365 records it on them. Empty: their calls are AI rehearsals, texts to them are not sent, and Dynamics 365 gets no phone for them.", default: demoReach ? DEMO_REACH.clientPhone : "" },
  ...DEMO_STAFF.map(([key, label, mailbox]) => ({ key, label: `${label}'s mailbox`, ...MAILBOX, placeholder: "name@contoso.com", help: "One of QNBN's people in the starting records: the agents' emails to them go here, and Teams finds them by this account. Empty: their emails are previews and Teams does not reach them.", default: demoReach ? mailbox : "" })),
];
export const reachSettings = settings.define({
  id: REACH_ID,
  title: "Test contacts in the starting records",
  area: "Organisation",
  tab: "card",
  description: "Where the agents' emails and calls to the people in the starting records go (the clients' representatives, partners and vendors the product ships with, and QNBN's own people), and what Dynamics 365 records for them. A customer's deployment starts with none of them: empty means nobody is reached and nothing is written. The demonstration's own tenant starts with the demo's test contacts.",
  read: "admin",
  apply: "restart",
  fields: REACH_FIELDS,
});
/** Reach values as the app takes them: each one an address or number in the form Admin takes, else its default. */
const reachOf = (values) => Object.fromEntries(REACH_FIELDS.map((f) => [f.key, typeof values?.[f.key] === "string" && values[f.key].length <= f.max && (!values[f.key] || f.pattern.test(values[f.key])) ? values[f.key] : f.default]));
const startReach = reachOf(savedValuesSync(REACH_ID));
trackRestart(REACH_ID, startReach, () => reachOf(reachSettings.get()));
// The starting records' outside people's email and phone ("" when none is set: nobody is reached).
export const CLIENT_REACH = Object.freeze({ email: startReach.clientEmail, phone: startReach.clientPhone });
// QNBN's own people's mailboxes by contact key ("" when none is set).
export const STAFF_REACH = Object.freeze(Object.fromEntries(DEMO_STAFF.map(([key]) => [key, startReach[key]])));
/** Dynamics 365 columns of the test contacts' reach, only those set: an empty one is left out, never written. */
export const reachColumns = (columns) => Object.fromEntries(Object.entries(columns).filter(([, value]) => value));

const CLIENT_ROWS = [
  ["ACC-OOREDOO", "Ooredoo", "Ooredoo", "Telecom operators", "Licensed operator (wholesale)", "c_ooredoo", "Enhanced", 2014, "ooredoo", ["CO-WB", "CO-MS", "CO-LS", "CO-RY", "CO-WK", "CO-KH"], { "CO-CO": 18, COLO: 14, XC: 40 }],
  ["ACC-VODAFONE", "Vodafone Qatar", "Vodafone", "Telecom operators", "Licensed operator (wholesale)", "c_vodafone", "Enhanced", 2014, "vodafone", ["CO-MS", "CO-WB", "CO-LS", "CO-RY", "CO-WK"], { "CO-CO": 12, COLO: 10, XC: 28 }],
  ["ACC-MOI", "Ministry of Interior (MoI)", "MoI", "Government & security", "Government", "c_moi", "Critical", 2015, "moi", GOV, { "P2P-2": 58, C2NSE: 140 }],
  ["ACC-MOFA", "Ministry of Foreign Affairs (MoFA)", "MoFA", "Government & security", "Government", "c_mofa", "Critical", 2015, "mofa", GOV, { "P2P-2": 22 }],
  ["ACC-MCIT", "Ministry of Communications and IT (MCIT)", "MCIT", "Government & security", "Government", "c_mcit", "Enhanced", 2015, "mcit", GOV, { "P2P-2": 18, "CO-CO": 8 }],
  ["ACC-DIWAN", "Emiri Diwan", "Emiri Diwan", "Government & security", "Government", "c_emiri_diwan", "Critical", 2016, "diwan", ["CO-WB", "CO-MS", "POP-KAT"], { "P2P-2": 12 }],
  ["ACC-CRA", "Communications Regulatory Authority (CRA)", "CRA", "Government & security", "Regulator", "c_cra", "Standard", 2016, "cra", ["CO-WB", "POP-KAT"], { "P2P-2": 4 }],
  ["ACC-MME", "Ministry of Municipality (Baladiya)", "Baladiya", "Government & security", "Government", "c_mme", "Standard", 2017, "mm", METRO, { "P2P-2": 28, "C2C-2": 180 }],
  ["ACC-MOEHE", "Ministry of Education and Higher Education (MOEHE)", "MOEHE", "Education", "Government", "c_moehe", "Standard", 2016, "edu", NATION, { "P2P-2": 150, "P2P-1F": 20 }, true],
  ["ACC-MOPH", "Ministry of Public Health (MoPH)", "MoPH", "Health", "Government", "c_moph", "Critical", 2017, "moph", ["SITE-HMC", "POP-SADD", "CO-WK", "CO-KH", "POP-QF", "CO-LS", "POP-UMS", "POP-OAP", "CO-RY", "POP-SH"], { "P2P-2": 38 }],
  ["ACC-HMC", "Hamad Medical Corporation (HMC)", "HMC", "Health", "Government", "c_hmc", "Critical", 2015, "hmc", ["SITE-HMC", "POP-SADD", "CO-WK", "CO-KH", "POP-QF", "CO-LS", "POP-UMS", "POP-OAP", "CO-RY", "POP-DK", "POP-MSD"], { "P2P-2": 66 }],
  ["ACC-PWA", "Public Works Authority (Ashghal)", "Ashghal", "Government & security", "Government", "c_pwa", "Enhanced", 2016, "ashghal", NATION, { "P2P-2": 18, "C2C-2": 260 }],
  ["ACC-ISF", "ISF", "ISF", "Government & security", "Government", "c_isf", "Critical", 2016, "isf", GOV, { "P2P-2": 30 }],
  ["ACC-QAG", "QAG", "QAG", "Government & security", "Government", "c_qag", "Critical", 2017, "qag", ["CO-WB", "CO-MS", "CO-RY", "POP-SH"], { "P2P-2": 12 }],
  ["ACC-GN", "Government Network (GN)", "GN", "Government & security", "Government", "c_gn", "Critical", 2015, "gn", GOV, { "P2P-2": 38, "CO-CO": 24 }],
  ["ACC-SC", "Supreme Committee for Delivery & Legacy (SC)", "SC", "Events & venues", "Government", "c_sc", "Enhanced", 2018, "sc", [...VENUES, "CO-WB"], { "P2P-2": 36 }],
  ["ACC-SJC", "Supreme Judicial Council (SJC)", "SJC", "Government & security", "Government", "c_sjc", "Enhanced", 2018, "sjc", GOV, { "P2P-2": 18 }],
  ["ACC-NCSA", "National Cyber Security Agency (NCSA)", "NCSA", "Government & security", "Government", "c_ncsa", "Critical", 2020, "ncsa", ["CO-WB", "CO-MS", "DC-DS"], { "P2P-2": 6 }],
  ["ACC-GAC", "General Authority of Customs (GAC)", "Customs", "Transport & customs", "Government", "c_gac", "Enhanced", 2017, "customs", ["POP-HP", "POP-HIA", "CO-WK", "CO-MS", "POP-AS"], { "P2P-2": 20 }],
  ["ACC-QM", "Qatar Museums", "Qatar Museums", "Real estate & hospitality", "Government", "c_qm", "Standard", 2018, "qm", ["CO-MS", "POP-KAT", "CO-WB", "POP-QF"], { "P2P-2": 14 }],
  ["ACC-QE", "QatarEnergy", "QatarEnergy", "Energy", "Enterprise", "c_qatarenergy", "Critical", 2016, "qatarenergy", ["POP-RL", "POP-MSD", "POP-DK", "CO-WB", "CO-KH"], { "P2P-2": 40, "CO-CO": 10 }],
  ["ACC-QG", "Qatargas", "Qatargas", "Energy", "Enterprise", "c_qatargas", "Enhanced", 2016, "qatargas", ["POP-RL", "CO-KH", "CO-WB"], { "P2P-2": 16 }],
  ["ACC-MCD", "McDermott", "McDermott", "Energy", "Enterprise", "c_mcdermott", "Standard", 2021, "mcdermott", ["POP-RL", "CO-WB"], { "P2P-2": 6 }],
  ["ACC-TOTAL", "TotalEnergies", "TotalEnergies", "Energy", "Enterprise", "c_totalenergies", "Standard", 2019, "totalenergies", ["POP-PRL", "CO-WB", "POP-RL"], { "P2P-2": 5 }],
  ["ACC-SAIPEM", "Saipem", "Saipem", "Energy", "Enterprise", "c_saipem", "Standard", 2022, "saipem", ["POP-MSD", "CO-WB"], { "P2P-2": 4 }],
  ["ACC-DUKHAN", "Dukhan Bank", "Dukhan Bank", "Finance", "Enterprise", "c_dukhan", "Enhanced", 2017, "dukhanbank", BANKS, { "P2P-2": 22 }],
  ["ACC-QIIB", "QIIB", "QIIB", "Finance", "Enterprise", "c_qiib", "Enhanced", 2017, "qiib", BANKS, { "P2P-2": 26 }],
  ["ACC-TGS", "The Group Securities", "Group Securities", "Finance", "Enterprise", "c_group_securities", "Standard", 2020, "groupsec", ["CO-WB", "POP-KAT"], { "P2P-2": 3 }],
  ["ACC-ARTV", "Al Rayyan TV", "Al Rayyan TV", "Media & broadcast", "Broadcaster", "c_al_rayyan_tv", "Standard", 2018, "alrayyantv", ["CO-RY", "CO-MS", "SITE-ABA"], { "P2P-2": 8 }],
  ["ACC-BEIN", "beIN Sports", "beIN", "Media & broadcast", "Broadcaster", "c_bein", "Enhanced", 2016, "bein", ["CO-WB", "CO-MS", ...VENUES], { "P2P-2": 34 }],
  ["ACC-ALKASS", "Al Kass Sports Channels", "Al Kass", "Media & broadcast", "Broadcaster", "c_alkass", "Standard", 2018, "alkass", ["SITE-KIS", "SITE-ABA", "CO-RY", "CO-MS"], { "P2P-2": 12 }],
  ["ACC-MSHEIREB", "Msheireb Properties", "Msheireb", "Real estate & hospitality", "Real-estate developer", "c_msheireb", "Enhanced", 2016, "msheireb", ["CO-MS", "POP-SADD"], { "P2P-2": 18, "C2C-2": 40 }],
  ["ACC-AKH", "Aspire Katara Hospitality", "AKH", "Real estate & hospitality", "Enterprise", "c_akh", "Standard", 2019, "akh", ["POP-KAT", "CO-WB", "POP-PRL", "CO-LS"], { "P2P-2": 22 }],
  ["ACC-JAIDAH", "Al Jaidah Motors and Trading Company", "Al Jaidah", "Real estate & hospitality", "Enterprise", "c_aljaidah", "Standard", 2021, "aljaidah", ["POP-IA", "POP-SADD", "POP-ABH"], { "P2P-2": 7 }],
  ["ACC-QCHEH", "QCHEH", "QCHEH", "Events & venues", "Enterprise", "c_qcheh", "Standard", 2022, "qcheh", ["SITE-DECC", "CO-WB"], { "P2P-2": 5 }],
  ["ACC-MSFT", "Microsoft", "Microsoft", "Cloud & data centres", "Hyperscaler", "c_microsoft", "Critical", 2021, "microsoft", ["DC-DS", "POP-IA", "CO-WB", "CO-MS", "DC-QSTP"], { "P2P-2": 6, "CO-CO": 8 }],
  ["ACC-GOOGLE", "Google", "Google", "Cloud & data centres", "Hyperscaler", "c_google", "Critical", 2022, "google", ["DC-DS", "POP-IA", "CO-WB", "CO-MS"], { "P2P-2": 4, "CO-CO": 6 }],
  ["ACC-ESHAILSAT", "Es'hailSat", "Es'hailSat", "Media & broadcast", "Enterprise", "c_eshailsat", "Enhanced", 2019, "eshailsat", ["CO-RY", "POP-SH", "CO-MS"], { "P2P-2": 6 }],
  ["ACC-GBI", "Gulf Bridge International (GBI)", "GBI", "Cloud & data centres", "International carrier", "c_gbi_noc", "Critical", 2015, "gbi", ["LS-GBI", "CO-MS", "CO-WB", "POP-AS"], { "P2P-2": 4, "CO-CO": 4 }],
  ["ACC-GSMA", "GSMA · MWC Doha", "MWC Doha", "Events & venues", "Event organiser", "c_mwc_venue", "Enhanced", 2026, "gsma", ["SITE-DECC", "CO-WB", "CO-MS"], { "P2P-2": 2 }],
  ["ACC-HIA", "Hamad International Airport", "HIA", "Transport & customs", "Enterprise", null, "Critical", 2016, "hia", ["POP-HIA", "CO-MS", "CO-WK"], { "P2P-2": 18 }],
  ["ACC-QF", "Qatar Foundation", "QF", "Education", "Enterprise", null, "Enhanced", 2015, "qf", ["POP-QF", "DC-QSTP", "CO-RY"], { "P2P-2": 20 }, true],
  ["ACC-QSTP", "Qatar Science & Technology Park", "QSTP", "Cloud & data centres", "Enterprise", null, "Enhanced", 2018, "qstp", ["DC-QSTP", "POP-QF"], { "P2P-2": 6 }],
  ["ACC-ASPIRE", "Aspire Zone Foundation", "Aspire", "Events & venues", "Enterprise", null, "Standard", 2017, "aspire", ["SITE-KIS", "CO-RY"], { "P2P-2": 8 }],
  ["ACC-KAHRAMAA", "Kahramaa", "Kahramaa", "Utilities", "Government", null, "Critical", 2016, "km", ["CO-RY", "POP-SH", "POP-JML", "CO-WK", "CO-KH", "POP-MSD"], { "P2P-2": 24 }],
];
export const CLIENTS = CLIENT_ROWS.map(([id, name, short, sector, type, contact, sla, since, domain, sites, mix, education]) => ({ id, name, short, sector, type, contact, sla, since, domain: `${domain}.example`, sites, mix, education: Boolean(education) }));
const CLIENT = Object.fromEntries(CLIENTS.map((c) => [c.id, c]));
/** The client a network-twin circuit's client name belongs to. */
export const clientByName = (name) => CLIENTS.find((c) => c.name === name || c.short === name) ?? null;

const REGION_RULES = [
  ["Doha", (s) => s.lat > 25.2 && s.lat < 25.37 && s.lon > 51.47],
  ["Lusail & the north-east", (s) => s.lat >= 25.37 && s.lat < 25.6 && s.lon > 51.38],
  ["Al Rayyan & the west", (s) => s.lat > 25.17 && s.lat < 25.6 && s.lon <= 51.47],
  ["Al Wakrah & the south", (s) => s.lat <= 25.2],
  ["Al Khor & Ras Laffan", (s) => s.lat >= 25.6 && s.lon > 51.3],
];
/** The operations region a place is in. */
export const regionOf = (site) => (site ? (REGION_RULES.find(([, test]) => test(site))?.[0] ?? "The north and west coast") : "Doha");
// ---------- the generator ----------
const CODE = { "P2P-2": "P2P", "P2P-1F": "P1F", "CO-CO": "COC", MBH: "MBH", "C2C-2": "C2C", C2NSE: "NSE", GPON: "GPN", COLO: "COL", XC: "XCN" };
const OPERATOR_CORE = { "ACC-OOREDOO": "CO-WB", "ACC-VODAFONE": "CO-MS" };
const SEVERITY = { critical: 3, high: 2, standard: 1 };
const isCo = (id) => id.startsWith("CO-");

/**
 * QNBN's records for the anchor day: fibre services, service orders, trouble tickets and major incidents, dig permits,
 * field jobs, revenue, contacts and the sales pipeline. `net` is the network twin's model (sites, segments, cells,
 * circuits, permits, hexes) and `route(from, to, downSet)` its router. Times are epoch milliseconds around the anchor
 * day (history: the 90 days before it); the runtime moves them forward so the history always ends yesterday.
 */
export function buildQnbn({ net, route, along = null, anchor = QNBN_ANCHOR }) {
  const end = dohaMidnight(anchor);
  const start = end - 90 * DAY;
  const SITE = Object.fromEntries(net.sites.map((s) => [s.id, s]));
  const SEG = Object.fromEntries(net.segments.map((s) => [s.id, s]));
  const at = (id) => [SITE[id].lat, SITE[id].lon];
  const radial = (a, b) => (a && b ? km(at(a), at(b)) : 0);
  const routes = new Map();
  const path = (a, b, avoid = null) => {
    const key = `${a}>${b}>${avoid?.join(",") ?? ""}`;
    if (!routes.has(key)) routes.set(key, !a || !b || a === b ? { segments: [], km: 0 } : (route(a, b, new Set(avoid ?? [])) ?? null));
    return routes.get(key);
  };
  const cos = net.sites.filter((s) => isCo(s.id)).map((s) => s.id);
  const nearestCo = (id) => cos.reduce((best, c) => (radial(id, c) < radial(id, best) ? c : best), cos[0]);
  const chainEnds = (ids) => {
    const segs = ids.map((id) => SEG[id]).filter(Boolean);
    if (!segs.length) return [null, null];
    if (segs.length === 1) return [segs[0].from, segs[0].to];
    const shared = (x, y) => [x.from, x.to].find((s) => s === y.from || s === y.to);
    const first = segs[0].from === shared(segs[0], segs[1]) ? segs[0].to : segs[0].from;
    const z = segs.at(-1);
    const last = z.from === shared(z, segs.at(-2)) ? z.to : z.from;
    return [first, last];
  };
  const routeKm = (ids) => round(ids.reduce((sum, id) => sum + (SEG[id]?.lengthKm ?? 0), 0), 1);
  const counters = {};
  const nextId = (product) => {
    counters[product] = (counters[product] ?? 10000) + 1 + (hash(`${product}${counters[product]}`) % 3);
    return `QN-${CODE[product]}-${counters[product]}`;
  };

  // ---- fibre services ----
  const services = [];
  const lifecycle = (rand, since) => {
    const r = rand();
    const sinceMs = Math.max(Date.parse(`${since}-01-15T00:00:00Z`), end - 11 * 365 * DAY);
    if (r < 0.018) return { status: "pending", activatedOn: null };
    if (r < 0.075) return { status: "active", activatedOn: start + Math.floor(rand() * 89) * DAY + 10 * H };
    const activatedOn = sinceMs + Math.floor((end - 90 * DAY - sinceMs) * rand() ** 0.75 / DAY) * DAY + 9 * H;
    const t = rand();
    if (t < 0.025) return { status: "ceased", activatedOn, ceasedOn: start + Math.floor(rand() * 88) * DAY + 13 * H };
    if (t < 0.03) return { status: "suspended", activatedOn };
    return { status: "active", activatedOn };
  };
  const criticalityOf = (client, product) => {
    if (["COLO", "XC"].includes(product)) return "standard";
    if (product === "MBH" || product === "GPON") return "high";
    if (client.sla === "Critical") return ["C2C-2"].includes(product) ? "high" : "critical";
    return client.sla === "Enhanced" ? "high" : "standard";
  };
  const add = (rand, client, product, fields) => {
    const life = fields.status ? { status: fields.status, activatedOn: fields.activatedOn } : lifecycle(rand, client.since);
    const criticality = fields.criticality ?? criticalityOf(client, product);
    const sla = criticality === "critical" ? "Critical" : ["MBH", "GPON"].includes(product) ? "Enhanced" : client.sla === "Critical" ? "Enhanced" : client.sla;
    const s = { client: client.id, product, protection: null, fibres: PRODUCTS[product].fibres ?? 0, ...life, ...fields, criticality, sla };
    s.region = regionOf(SITE[s.bEnd] ?? SITE[s.aEnd]);
    services.push(s);
    return s;
  };

  // 1. The network twin's named circuits: the flagship services the demo's faults land on.
  for (const c of net.circuits) {
    const client = clientByName(c.client);
    if (!client) continue;
    const product = /dark fibre/i.test(c.type) ? "CO-CO" : /backhaul|small cells|small-cell/i.test(c.type) ? "MBH" : /ITS ring/i.test(c.type) ? "C2C-2" : "P2P-2";
    const [a, b] = chainEnds(c.path);
    const rand = seeded(hash(`flag:${c.id}`));
    add(rand, client, product, { id: c.id, name: `${client.short} · ${c.type}`, aEnd: a, bEnd: b, distanceKm: round(radial(a, b), 1), routeKm: routeKm(c.path), path: c.path, protection: c.protection, bandwidth: c.bandwidth, mrc: c.monthlyQar, nrc: PRODUCTS[product].nrc * 2 + SLA.patchingQar * 4, criticality: c.criticality, status: "active", activatedOn: end - (400 + Math.floor(rand() * 1800)) * DAY, flagship: true });
  }

  // 2. Mobile backhaul: every 5G site not on a named circuit, for its operator (shared sites for both).
  for (const cell of net.cells) {
    if (cell.circuit) continue;
    const ops = /Shared/.test(cell.operator) ? ["ACC-OOREDOO", "ACC-VODAFONE"] : [cell.operator === "Ooredoo" ? "ACC-OOREDOO" : "ACC-VODAFONE"];
    for (const op of ops) {
      const client = CLIENT[op];
      const rand = seeded(hash(`mbh:${cell.id}:${op}`));
      const core = OPERATOR_CORE[op];
      const r = path(core, cell.hub) ?? { segments: [], km: 0 };
      const d = km(at(core), [cell.lat, cell.lon]);
      const q = quote({ product: "MBH", distanceKm: d });
      add(rand, client, "MBH", { id: nextId("MBH"), name: `${client.short} ${cell.tech} site ${cell.id} · ${cell.cluster}`, aEnd: core, bEnd: cell.hub, cell: cell.id, distanceKm: round(d, 1), routeKm: round(r.km + km(at(cell.hub), [cell.lat, cell.lon]), 1), path: r.segments, bandwidth: cell.tech === "5G" ? "25G" : "10G", mrc: q.mrc, nrc: q.nrc });
    }
  }

  // 3. GPON wholesale access: one service per operator per OLT area (the hub site), billed per home connected.
  const areas = new Map();
  for (const h of net.hexes) areas.set(h.hub, (areas.get(h.hub) ?? 0) + (h.homes * h.takeup) / 100);
  for (const [hub, connected] of areas) {
    if (!SITE[hub] || connected < 40) continue;
    for (const [op, share] of [["ACC-OOREDOO", 0.62], ["ACC-VODAFONE", 0.38]]) {
      const client = CLIENT[op];
      const homes = Math.round(connected * share);
      const r = path(OPERATOR_CORE[op], hub) ?? { segments: [], km: 0 };
      add(seeded(hash(`gpon:${hub}:${op}`)), client, "GPON", { id: nextId("GPON"), name: `${client.short} · GPON access · ${SITE[hub].name} OLT area`, aEnd: OPERATOR_CORE[op], bEnd: hub, distanceKm: round(radial(OPERATOR_CORE[op], hub), 1), routeKm: r.km, path: r.segments, homes, bandwidth: `${homes.toLocaleString("en-US")} homes`, mrc: quote({ product: "GPON", homes }).mrc, nrc: 0, status: "active", activatedOn: end - (300 + (hash(hub) % 2400)) * DAY });
    }
  }

  // 4. Every client's own mix: P2P links between its sites, CO-CO dark fibre, cabinet rings, colocation and cross-connects.
  for (const client of CLIENTS) {
    const rand = seeded(hash(`svc:${client.id}`));
    const sites = client.sites.filter((id) => SITE[id]);
    const homeCos = sites.filter(isCo);
    for (const [product, count] of Object.entries(client.mix)) {
      for (let i = 0; i < count; i++) {
        let a;
        let b;
        let name;
        if (product === "COLO" || product === "XC") {
          a = b = pick(rand, homeCos.length ? homeCos : cos);
          name = product === "COLO" ? `${client.short} · colocation rack ${1 + Math.floor(rand() * 4)}${"ABCD"[Math.floor(rand() * 4)]}-${String(1 + Math.floor(rand() * 24)).padStart(2, "0")} · ${SITE[a].name}` : `${client.short} · cross-connect XC-${String(100 + Math.floor(rand() * 900))} · ${SITE[a].name}`;
        } else if (product === "CO-CO") {
          a = pick(rand, homeCos.length ? homeCos : cos);
          b = pick(rand, cos.filter((c) => c !== a));
          name = `${client.short} · ${SITE[a].name} ↔ ${SITE[b].name} (CO-CO)`;
        } else if (product === "C2C-2" || product === "C2NSE") {
          b = pick(rand, sites);
          a = nearestCo(b);
          name = product === "C2C-2" ? `${client.short} · cabinet link ${String(i + 1).padStart(3, "0")} · ${SITE[b].name}` : `${client.short} · national security sub-ring ${String(i + 1).padStart(3, "0")} · ${SITE[b].name}`;
        } else {
          a = pick(rand, sites);
          if (rand() < 0.6) {
            // A short tail from the client's building to the nearest QNBN site (the first distance band).
            const premises = { Education: "school", Health: "health centre", Finance: "branch", "Media & broadcast": "studio", Energy: "facility", "Events & venues": "venue link", "Transport & customs": "terminal" }[client.sector] ?? "building";
            b = a;
            a = nearestCo(b) === b ? pick(rand, cos.filter((c) => c !== b)) : nearestCo(b);
            const r = path(a, b) ?? { segments: [], km: 0 };
            const d = round(0.6 + rand() * 4.2, 1);
            const q = quote({ product, distanceKm: d, education: client.education });
            const tail = add(rand, client, product, { id: nextId(product), name: `${client.short} · ${premises} ${String(i + 1).padStart(3, "0")} (${SITE[b].name.replace(/ (CO|POP)$/, "")}) ↔ ${SITE[a].name}`, aEnd: a, bEnd: b, distanceKm: d, routeKm: round(r.km + d * 0.4, 1), path: r.segments, connections: 1, bandwidth: product === "P2P-1F" ? "1 fibre" : "2 fibres", mrc: q.mrc, nrc: q.nrc });
            if (tail.path.length && tail.criticality === "critical") tail.protection = path(a, b, tail.path)?.segments ?? null;
            continue;
          }
          // Otherwise between two of the client's sites: the next one along, or the nearest central office.
          const others = sites.filter((x) => x !== a).sort((x, y) => radial(a, x) - radial(a, y));
          const near = [...new Set([...others.slice(0, 2), nearestCo(a)])].filter((x) => x !== a);
          b = rand() < 0.72 && near.length ? pick(rand, near) : others.length ? pick(rand, others) : pick(rand, cos.filter((c) => c !== a));
          name = `${client.short} · ${SITE[a].name} ↔ ${SITE[b].name}`;
        }
        const r = path(a, b) ?? { segments: [], km: 0 };
        // A C2NSE link is one hop of a sub-ring between street cabinets: tens to hundreds of metres (tariff R-06 bands).
        const d = product === "C2NSE" ? round(0.04 + (hash(`${client.id}:nse:${i}`) % 920) / 1000, 3) : a === b ? round(0.3 + rand() * 1.2, 1) : round(radial(a, b), 1);
        const connections = ["P2P-2", "CO-CO"].includes(product) && rand() < 0.18 ? 2 : 1;
        const q = quote({ product, distanceKm: d, connections, education: client.education });
        const s = add(rand, client, product, { id: nextId(product), name, aEnd: a, bEnd: b, distanceKm: d, routeKm: a === b ? d : r.km, path: r.segments, connections, bandwidth: product === "P2P-1F" ? "1 fibre" : connections > 1 ? `${connections * 2} fibres` : "2 fibres", mrc: q.mrc, nrc: q.nrc });
        // Critical links have a diverse route on other cables where the network has one.
        if (s.path.length && (s.criticality === "critical" || (s.criticality === "high" && rand() < 0.3))) s.protection = path(a, b, s.path)?.segments ?? null;
      }
    }
  }
  const SERVICE = Object.fromEntries(services.map((s) => [s.id, s]));
  const byClient = (id) => services.filter((s) => s.client === id);
  // ---- service orders: the services activated in the last 90 days, the ones in flight, and a few cancelled ----
  const yy = anchor.slice(2, 4);
  let orderSeq = 4100;
  const orderId = () => `SO-${yy}-${++orderSeq}`;
  const subWorkingDays = (ms, n) => {
    let t = ms;
    for (let k = 0, guard = 0; k < n && guard < 400; guard++) {
      t -= DAY;
      if (isWorkingDay(t)) k++;
    }
    return t;
  };
  const stageTimes = (orderedAt, doneAt, rfsBuilding, upTo = ORDER_STAGES.length - 1) => {
    const stages = ORDER_STAGES.filter((s) => !rfsBuilding || !["Permits", "Civil works"].includes(s));
    const list = [];
    stages.forEach((stage, i) => {
      if (ORDER_STAGES.indexOf(stage) > upTo) return;
      list.push({ stage, at: Math.round(orderedAt + ((doneAt - orderedAt) * i) / (stages.length - 1)) });
    });
    return list;
  };
  const orders = [];
  const makeOrder = (s, fields) => {
    const o = { id: orderId(), client: s.client, service: s.id, product: s.product, title: s.name, aEnd: s.aEnd, bEnd: s.bEnd, distanceKm: s.distanceKm, connections: s.connections ?? 1, mrc: s.mrc, nrc: s.nrc, quoteQar: s.mrc * 12 + s.nrc, region: s.region, owner: "frontoffice", channel: "Client portal", ...fields };
    orders.push(o);
    s.order = o.id;
    return o;
  };
  for (const s of services) {
    if (s.flagship || !s.activatedOn || s.activatedOn < start) continue;
    const rand = seeded(hash(`order:${s.id}`));
    const rfsBuilding = ["MBH", "GPON", "COLO", "XC"].includes(s.product) ? rand() < 0.9 : rand() < 0.68;
    const targetDays = rfsBuilding ? SLA.supplyWorkingDays : 20 + Math.floor(rand() * 26);
    const late = rand() < (rfsBuilding ? 0.05 : 0.1);
    const supplyDays = late ? targetDays + 1 + Math.floor(rand() * (rfsBuilding ? 4 : 6)) : Math.max(3, targetDays - Math.floor(rand() * (rfsBuilding ? 6 : 9)));
    const orderedAt = subWorkingDays(s.activatedOn, supplyDays) - Math.round(rand() * 5) * H;
    const committedAt = addWorkingDays(orderedAt, targetDays);
    const delayDays = Math.max(0, supplyDays - targetDays);
    makeOrder(s, { status: "completed", stage: "Handover", orderedAt, committedAt, rfsAt: s.activatedOn, rfsBuilding, targetDays, supplyDays, delayDays, compensationDays: supplyCompensationDays(delayDays), onTime: delayDays === 0, stages: stageTimes(orderedAt, s.activatedOn, rfsBuilding), channel: pick(rand, ["Client portal", "Client portal", "Email", "Account manager", "TT web portal"]) });
  }
  // In flight: the pending services, and the orders the demo talks about.
  const SHOWCASE = [
    ["ACC-GSMA", "P2P-2", "SITE-DECC", "CO-WB", 12, "Splicing", 16, 5, false, "MWC Doha build-up: 12 temporary links DECC ↔ West Bay CO (40G + 12 pairs)", "high"],
    ["ACC-MSFT", "CO-CO", "DC-DS", "DC-QSTP", 2, "Permits", 18, 12, false, "Doha South ↔ QSTP data-centre interconnect: 2 diverse dark fibre pairs", "critical"],
    ["ACC-HMC", "P2P-2", "CO-WK", "SITE-HMC", 1, "Survey", 6, 22, false, "Al Wakrah Hospital: diverse second route to Hamad General Hospital", "critical"],
    ["ACC-MOI", "C2NSE", "CO-LS", "CO-LS", 24, "Civil works", 28, 4, false, "C2NSE sub-ring Lusail phase 3: 24 street cabinets (call-off under the 500-link order)", "high"],
    ["ACC-PWA", "C2C-2", "CO-KH", "POP-SIM", 120, "Feasibility", 3, 38, false, "Al Shamal Road radar cameras: 120 cabinet-to-cabinet links", "high"],
    ["ACC-VODAFONE", "MBH", "CO-MS", "CO-LS", 36, "OTDR acceptance", 12, 1, true, "5G backhaul batch 14: 36 cell sites in Lusail and Al Daayen", "high"],
    ["ACC-GOOGLE", "CO-CO", "DC-DS", "CO-WB", 1, "Quoted", 2, 26, false, "Third dark fibre pair Doha South ↔ West Bay CO", "critical"],
    ["ACC-BEIN", "P2P-2", "SITE-DECC", "CO-MS", 2, "Approved", 4, 9, true, "MWC Doha broadcast contribution: DECC ↔ beIN broadcast centre", "high"],
    ["ACC-QE", "P2P-2", "POP-RL", "CO-KH", 2, "Splicing", 31, -2, false, "Ras Laffan ↔ Al Khor: 4 more fibres for North Field East", "critical"],
  ];
  for (const [clientId, product, a, b, connections, stage, daysAgo, dueInDays, rfsBuilding, title, criticality] of SHOWCASE) {
    const client = CLIENT[clientId];
    const rand = seeded(hash(`showcase:${title}`));
    const r = path(a, b) ?? { segments: [], km: 0 };
    const d = product === "C2NSE" ? 0.35 : a === b ? 1.2 : round(radial(a, b), 1);
    const q = quote({ product, distanceKm: d, connections, education: client.education });
    const s = add(rand, client, product, { id: nextId(product), name: `${client.short} · ${title.split(":")[0]}`, aEnd: a, bEnd: b, distanceKm: d, routeKm: r.km, path: r.segments, connections, bandwidth: `${connections} connection${connections > 1 ? "s" : ""}`, mrc: q.mrc, nrc: q.nrc, status: "pending", activatedOn: null, criticality, showcase: true });
    const orderedAt = end - daysAgo * DAY + 10 * H;
    const committedAt = dueInDays >= 0 ? addWorkingDays(end, dueInDays) + 12 * H : subWorkingDays(end, -dueInDays) + 12 * H;
    const upTo = ORDER_STAGES.indexOf(stage);
    const delayDays = dueInDays < 0 ? -dueInDays : 0;
    makeOrder(s, { status: "open", stage, title, orderedAt, committedAt, rfsAt: null, rfsBuilding, targetDays: workingDaysBetween(orderedAt, committedAt), supplyDays: null, delayDays, compensationDays: supplyCompensationDays(delayDays), onTime: delayDays === 0, atRisk: delayDays > 0 || (dueInDays <= 5 && upTo < ORDER_STAGES.indexOf("Splicing")), stages: stageTimes(orderedAt, end - 2 * H, rfsBuilding, upTo), channel: pick(rand, ["Account manager", "Email", "Client portal"]), showcase: true, quoteQar: q.firstYear });
  }
  for (const s of services.filter((x) => x.status === "pending" && !x.showcase)) {
    const rand = seeded(hash(`open:${s.id}`));
    const rfsBuilding = rand() < 0.75;
    const targetDays = rfsBuilding ? SLA.supplyWorkingDays : 22 + Math.floor(rand() * 20);
    const orderedAt = end - (1 + Math.floor(rand() * (rfsBuilding ? 13 : 40))) * DAY + 9 * H;
    const committedAt = addWorkingDays(orderedAt, targetDays);
    const done = Math.min(0.95, workingDaysBetween(orderedAt, end) / targetDays);
    const flow = ORDER_STAGES.filter((x) => !rfsBuilding || !["Permits", "Civil works"].includes(x));
    const stage = flow[Math.min(flow.length - 2, Math.floor(done * (flow.length - 1)))];
    const delayDays = committedAt < end ? workingDaysBetween(committedAt, end) : 0;
    makeOrder(s, { status: "open", stage, orderedAt, committedAt, rfsAt: null, rfsBuilding, targetDays, supplyDays: null, delayDays, compensationDays: supplyCompensationDays(delayDays), onTime: delayDays === 0, atRisk: delayDays > 0 || committedAt - end < 2 * DAY, stages: stageTimes(orderedAt, end - 3 * H, rfsBuilding, ORDER_STAGES.indexOf(stage)) });
  }
  const completedCount = orders.filter((o) => o.status === "completed").length;
  for (let i = 0; i < Math.round(completedCount * 0.035); i++) {
    const rand = seeded(hash(`cancel:${i}`));
    const client = pick(rand, CLIENTS);
    const product = Object.keys(client.mix)[0] ?? "P2P-2";
    const orderedAt = start + Math.floor(rand() * 80) * DAY + 10 * H;
    orders.push({ id: orderId(), client: client.id, service: null, product, title: `${client.short} · ${PRODUCTS[product].name}`, aEnd: client.sites[0], bEnd: client.sites[1] ?? client.sites[0], distanceKm: null, connections: 1, mrc: 0, nrc: 0, quoteQar: 0, region: regionOf(SITE[client.sites[0]]), owner: "frontoffice", channel: "Client portal", status: "cancelled", stage: "Feasibility", orderedAt, committedAt: addWorkingDays(orderedAt, 10), cancelledAt: orderedAt + (2 + Math.floor(rand() * 6)) * DAY, reason: pick(rand, ["Client withdrew the request", "No duct capacity on the requested route: alternative offered", "Duplicate of an earlier order", "Client chose a later date: re-ordered"]), stages: [{ stage: "Received", at: orderedAt }], onTime: true, delayDays: 0, compensationDays: 0 });
  }
  orders.sort((x, y) => x.orderedAt - y.orderedAt);

  // ---- trouble tickets and major incidents ----
  const CLOSURES = net.closures ?? [];
  const tickets = [];
  const incidents = [];
  let ticketSeq = 18200;
  const ticketId = () => `TT-${yy}-${++ticketSeq}`;
  const activeAt = (s, t) => s.activatedOn && s.activatedOn <= t && (!s.ceasedOn || s.ceasedOn > t);
  const closureOn = (rand, segId) => {
    const list = CLOSURES.filter((c) => c.segment === segId);
    return list.length ? pick(rand, list) : null;
  };
  const describe = (cause, s, seg, closure, rand) => {
    const segText = seg ? `${seg.id} (${seg.name})` : "the access cable";
    const otdr = seg ? round(rand() * seg.lengthKm, 2) : round(rand() * 1.5, 2);
    const texts = {
      excavation: [`Link down: third-party excavation cut ${segText}`, `RFTS located a break ${otdr} km from ${SITE[seg?.from]?.name ?? "the CO"}. Contractor equipment seen on site; checked against the active dig permits.`, "Excavated the damaged section, laid 60 m of new cable and spliced it at two new closures; bidirectional OTDR test passed."],
      civil: [`Link down: QNBN contractor damaged ${segText} during duct works`, `Our civil contractor reported damage at ${otdr} km while extending a duct.`, "Spliced the damaged fibres at a new closure; contractor's back-charge raised."],
      splice: [`Link down: splice failure ${closure ? `in closure ${closure.id}` : `on ${segText}`}`, `RFTS saw a step loss at ${closure?.km ?? otdr} km${closure ? ` (${closure.manhole})` : ""}.`, `Re-entered ${closure?.id ?? "the closure"}, re-spliced the failed fibres and verified with OTDR.`],
      water: [`Loss rising on ${segText}: water in ${closure ? `closure ${closure.id}` : "a closure"}`, `RFTS trend: loss up ${round(1 + rand() * 2.5, 1)} dB over 48 hours at ${closure?.km ?? otdr} km after rain.`, `Pumped out ${closure?.manhole ?? "the manhole"}, resealed the closure and replaced the wet splices.`],
      rodent: [`Link down: rodent damage in a duct on ${segText}`, `Break at ${otdr} km in a shallow duct section.`, "Replaced 40 m of cable in a protected sub-duct; spliced and tested."],
      power: [`Mains failure at ${SITE[s.aEnd]?.name ?? "a central office"}: generator start delayed`, "Site on batteries; active equipment of colocated clients at risk.", "Generator started manually by the MEP contractor; Kahramaa restored the mains."],
      odf: [`Link down at the ODF in ${SITE[s.aEnd]?.name ?? "the central office"}`, "Client reports loss of light; QNBN light levels low at the patch panel.", "Replaced a damaged patch cord at the ODF and cleaned the connectors."],
      customer: ["Client reports link down: no fault on QNBN's network", "QNBN's fibre and light levels normal end to end (RFTS and OTDR).", "No fault found on QNBN's network: the client replaced its optic (excused under the SLA)."],
      planned: [`Planned maintenance on ${segText} overran`, "Planned splicing window ran past its end time.", "Works completed and the link restored; clients informed."],
    };
    const [title, description, resolution] = texts[cause];
    return { title, description, resolution, otdrKm: seg ? otdr : null };
  };
  const CAUSE_HOURS = { excavation: [4.5, 13], civil: [4, 10], splice: [2.5, 7], water: [4, 14], rodent: [4, 11], power: [0.8, 3.5], odf: [0.4, 2.6], customer: [1, 5], planned: [1.2, 4] };
  const detectedFor = (cause, rand) => (["power", "planned"].includes(cause) ? "NOC alarm" : cause === "customer" ? "Client (TT web portal)" : cause === "odf" ? (rand() < 0.6 ? "Client (TT web portal)" : "NOC alarm") : rand() < 0.72 ? "RFTS (automatic)" : pick(rand, ["Client (TT web portal)", "Client (phone)", "Field patrol"]));
  const makeTicket = (s, opened, hours, cause, rand, extra = {}) => {
    const seg = SEG[extra.segment] ?? SEG[s.path?.length ? pick(rand, s.path) : null] ?? null;
    const closure = seg ? closureOn(rand, seg.id) : null;
    const text = describe(cause, s, seg, closure, rand);
    const fibreFault = ["excavation", "civil", "splice", "rodent"].includes(cause);
    const protectedOk = fibreFault && s.protection?.length && !s.protection.includes(seg?.id);
    const outage = !protectedOk && cause !== "water";
    const priority = extra.priority ?? (protectedOk ? "P3" : cause === "customer" ? "P4" : cause === "water" ? (s.criticality === "critical" ? "P2" : "P3") : s.criticality === "critical" ? "P1" : s.criticality === "high" ? "P2" : "P3");
    const restoredAt = Math.round(opened + hours * H);
    const frt = frtHours(opened, restoredAt, s.sla);
    const target = SLA_PROFILES[s.sla].frtHours;
    const excused = cause === "customer";
    const hoursOver = outage && !excused ? Math.max(0, frt - target) : 0;
    const credit = serviceCredit(s.mrc, hoursOver);
    const t = { id: ticketId(), client: s.client, service: s.id, product: s.product, priority, cause, causeLabel: CAUSES[cause], detectedBy: extra.detectedBy ?? detectedFor(cause, rand), title: protectedOk ? `On protection: ${text.title.replace(/^Link down: /, "")}` : text.title, description: protectedOk ? `${text.description} The service switched to its diverse route automatically; no outage for the client.` : text.description, resolution: text.resolution, segment: seg?.id ?? null, closure: closure?.id ?? null, otdrKm: text.otdrKm, region: s.region, openedAt: Math.round(opened), frtDueAt: frtDue(opened, s.sla), restoredAt, frtHours: round(frt, 2), frtTargetHours: target, slaProfile: s.sla, outage, outageMin: outage ? Math.round(hours * 60) : 0, excused, breach: hoursOver > 0, hoursOver: round(hoursOver, 2), creditShare: credit.share, creditQar: credit.amount, status: restoredAt > end ? "open" : "resolved", owner: priority === "P1" || priority === "P2" ? "operations" : "concierge", ...extra };
    if (t.status === "open") Object.assign(t, { restoredAt: null, resolution: null, frtHours: null, breach: false, hoursOver: 0, creditQar: 0, creditShare: 0, expectedRestoreAt: restoredAt });
    tickets.push(t);
    return t;
  };
  // Six major incidents in the 90 days: a cable cut, every unprotected service on it down at once.
  const MAJOR = [
    [6, 10.4, "LUS-KH-01", "DP-26-4710", "excavation", "Al Shamal Road widening: excavator cut the Lusail ↔ Al Khor trunk", 10.2],
    [21, 14.1, "RY-ANK-01", "DP-26-4790", "excavation", "Salwa Road interchange works cut the Al Rayyan ↔ Abu Nakhla cable", 6.1],
    [38, 2.3, "MS-RY-01", "DP-26-4520", "civil", "Kahramaa 11 kV cable replacement damaged the Msheireb ↔ Al Rayyan trunk", 5.4],
    [55, 9.2, "WK-HP-01", "DP-26-4602", "excavation", "Port access road works cut the Al Wakrah ↔ Hamad Port cable", 8.6],
    [70, 22.5, "JML-SH-01", null, "rodent", "Rodents and water in a shallow duct broke the Al Jemailiya ↔ Al Shahaniya cable", 11.3],
    [84, 11.0, "LUS-WB-02", "DP-26-4644", "excavation", "Lusail Expressway lane works cut the Lusail ↔ West Bay trunk", 6.8],
  ];
  let incidentSeq = 40;
  for (const [day, hour, segId, permit, cause, title, hours] of MAJOR) {
    const seg = SEG[segId];
    if (!seg) continue;
    const opened = start + day * DAY + hour * H;
    const rand = seeded(hash(`mi:${segId}:${day}`));
    const riding = services.filter((s) => activeAt(s, opened) && s.path?.includes(segId));
    const down = riding.filter((s) => !(s.protection?.length && !s.protection.includes(segId)));
    const id = `MI-${yy}-${String(++incidentSeq).padStart(3, "0")}`;
    // One child ticket per client (QNBN's practice): its services restored together, critical ones spliced first.
    const children = [];
    for (const clientId of [...new Set(down.map((s) => s.client))]) {
      const mine = down.filter((s) => s.client === clientId).sort((x, y) => (SEVERITY[y.criticality] ?? 0) - (SEVERITY[x.criticality] ?? 0) || y.mrc - x.mrc);
      const lead = mine[0];
      const t = makeTicket(lead, opened + Math.round(rand() * 6) * 60_000, hours * (lead.criticality === "critical" ? 0.55 + rand() * 0.2 : 0.85 + rand() * 0.25), cause, rand, { incident: id, segment: segId, priority: lead.criticality === "standard" ? "P2" : "P1", detectedBy: "RFTS (automatic)" });
      const restored = t.restoredAt ?? t.expectedRestoreAt;
      let credits = 0;
      for (const s of mine) {
        const over = Math.max(0, frtHours(t.openedAt, restored, s.sla) - SLA_PROFILES[s.sla].frtHours);
        credits += serviceCredit(s.mrc, over).amount;
      }
      Object.assign(t, { segment: segId, title: `Major incident ${id}: ${title}`, services: mine.map((s) => s.id), serviceCount: mine.length, mrcAffected: mine.reduce((sum, s) => sum + s.mrc, 0), creditQar: t.status === "open" ? 0 : credits, breach: t.status !== "open" && credits > 0 });
      children.push(t);
    }
    const credits = children.reduce((sum, t) => sum + t.creditQar, 0);
    const repairQar = Math.round(18_000 + seg.fibres * 95 + rand() * 9_000);
    incidents.push({ id, title, segment: segId, permit, cause, causeLabel: CAUSES[cause], lat: null, lon: null, openedAt: opened, restoredAt: opened + hours * H, durationH: hours, servicesDown: down.length, servicesRerouted: riding.length - down.length, clients: [...new Set(down.map((s) => s.client))].length, clientIds: [...new Set(riding.map((s) => s.client))], tickets: children.map((t) => t.id), homesAffected: down.filter((s) => s.product === "GPON").reduce((sum, s) => sum + (s.homes ?? 0), 0), cellsAffected: down.filter((s) => s.product === "MBH").length, creditsQar: credits, repairQar, recoveryQar: permit ? repairQar + credits : 0, rfoSentAt: opened + (hours + 20 + rand() * 30) * H, region: regionOf(SITE[seg.from]) });
  }
  // Day-to-day faults: about 3.4 a day, digging on working days in working hours, the rest at any time.
  const CAUSE_MIX = [["excavation", 0.28], ["civil", 0.05], ["splice", 0.12], ["water", 0.08], ["rodent", 0.03], ["power", 0.04], ["odf", 0.15], ["customer", 0.19], ["planned", 0.06]];
  const pool = services.filter((s) => s.product !== "COLO");
  for (let day = 0; day < 91; day++) {
    const rand = seeded(hash(`tickets:${anchor}:${day}`));
    const dayStart = start + day * DAY;
    const count = day === 90 ? 3 : Math.round(2 + rand() * 3 + (isWorkingDay(dayStart + 12 * H) ? 0.8 : -0.6));
    for (let k = 0; k < count; k++) {
      let cause = weighted(rand, CAUSE_MIX);
      const working = isWorkingDay(dayStart + 12 * H);
      if (["excavation", "civil", "planned"].includes(cause) && !working) cause = "splice";
      const hour = ["excavation", "civil"].includes(cause) ? 7 + rand() * 9 : cause === "planned" ? 1 + rand() * 4 : rand() * 24;
      const opened = dayStart + hour * H;
      if (opened >= end + 20 * H) continue;
      const candidates = pool.filter((s) => activeAt(s, opened) && (cause !== "power" || isCo(s.aEnd)) && (!["excavation", "civil", "splice", "water", "rodent", "planned"].includes(cause) || s.path?.length));
      if (!candidates.length) continue;
      const total = candidates.reduce((sum, s) => sum + 1 + s.routeKm, 0);
      let r = rand() * total;
      const s = candidates.find((x) => (r -= 1 + x.routeKm) <= 0) ?? candidates[0];
      const [lo, hi] = CAUSE_HOURS[cause];
      // Now and then a repair waits for a road-closure permit or site access: it runs past a working day.
      const delayed = ["excavation", "water", "rodent", "civil"].includes(cause) && rand() < 0.045 ? 2.6 + rand() * 1.4 : 1;
      const hours = (lo + (hi - lo) * rand() ** 1.4) * (s.criticality === "critical" ? 0.7 : 1) * delayed;
      makeTicket(s, opened, hours, cause, rand);
    }
  }
  // The queue the NOC is working right now: faults of the last day and a half, still being fixed.
  {
    const rand = seeded(hash(`open-now:${anchor}`));
    const OPEN_NOW = [["splice", 3, 9], ["water", 26, 30], ["odf", 3, 4], ["customer", 5, 8], ["excavation", 2.5, 7], ["rodent", 6, 14], ["splice", 1.2, 6], ["water", 20, 40], ["odf", 1.5, 3], ["customer", 11, 18], ["planned", 0.8, 3], ["splice", 4, 11]];
    for (const [cause, hoursAgo, duration] of OPEN_NOW) {
      const opened = end - hoursAgo * H;
      // Faults in the queue are within their repair time (water and client-side faults stop no service).
      const candidates = pool.filter((s) => activeAt(s, opened) && s.criticality !== "critical" && (["odf", "customer"].includes(cause) || s.path?.length) && (["water", "customer"].includes(cause) || frtDue(opened, s.sla) > end + 4 * H));
      const s = candidates[Math.floor(rand() * candidates.length)];
      if (s) makeTicket(s, opened, duration + hoursAgo * 0.2, cause, rand);
    }
  }
  tickets.sort((x, y) => x.openedAt - y.openedAt);
  // ---- dig permits near the routes: the history, plus the twin's active ones ----
  const WORKS = [["Ashghal", "road upgrade", 0.9], ["Ashghal", "junction improvement", 0.8], ["Kahramaa", "11 kV cable replacement", 0.75], ["Kahramaa", "water main renewal", 0.7], ["Baladiya", "drainage works", 0.6], ["Ooredoo", "duct extension", 0.5], ["Private developer", "building connection", 0.55], ["QRail", "utility diversion", 0.65], ["Ashghal", "street lighting", 0.4], ["QatarEnergy", "pipeline crossing", 0.7]];
  const ROADS = ["Al Shamal Road", "Salwa Road", "Lusail Expressway", "Al Khor Coastal Road", "Al Waab Street", "D-Ring Road", "C-Ring Road", "Corniche Street", "Dukhan Highway", "Mesaieed Road", "Al Rayyan Road", "Al Wakrah Road", "Umm Lekhba Interchange", "Al Bustan Street", "G-Ring Road", "Al Majd Road", "Orbital Highway"];
  const permits = [];
  const placeOn = (segId, distance) => {
    const seg = SEG[segId];
    const p = along ? along(seg.points, distance).point : seg.points[Math.floor(seg.points.length / 2)];
    return { lat: round(p[0], 5), lon: round(p[1], 5) };
  };
  const longSegs = net.segments.filter((s) => s.tier !== "access");
  for (let i = 0; i < 150; i++) {
    const rand = seeded(hash(`permit:${anchor}:${i}`));
    const [authority, work, heavy] = pick(rand, WORKS);
    const total = longSegs.reduce((sum, s) => sum + s.lengthKm, 0);
    let r = rand() * total;
    const seg = longSegs.find((s) => (r -= s.lengthKm) <= 0) ?? longSegs[0];
    const distance = round(rand() * seg.lengthKm, 2);
    const startsAt = start + Math.floor(rand() * 100) * DAY - 10 * DAY + 7 * H;
    const endsAt = startsAt + (3 + Math.floor(rand() * 40)) * DAY;
    const distanceM = Math.round(2 + rand() ** 1.6 * 80);
    const risk = round(Math.min(0.99, heavy * (1 - distanceM / 110) * (0.75 + rand() * 0.35)), 2);
    permits.push({ id: `DP-${yy}-${3000 + i * 7 + (hash(String(i)) % 7)}`, authority, holder: `${authority} · ${work}`, project: `${work[0].toUpperCase()}${work.slice(1)} on ${pick(rand, ROADS)}`, segment: seg.id, km: distance, ...placeOn(seg.id, distance), startsAt, endsAt, distanceM, risk, state: endsAt < end ? "closed" : startsAt > end ? "upcoming" : "active", incident: null });
  }
  for (const p of net.permits ?? []) {
    const rand = seeded(hash(`twin-permit:${p.id}`));
    const [authority] = p.holder.split(" · ");
    permits.push({ id: p.id, authority, holder: p.holder, project: p.holder.split(" · ")[1] ?? p.holder, segment: p.segment, km: p.km, lat: p.lat, lon: p.lon, startsAt: end - (5 + Math.floor(rand() * 20)) * DAY + 7 * H, endsAt: end + (10 + Math.floor(rand() * 40)) * DAY, distanceM: Math.round(3 + rand() * 25), risk: round(0.55 + rand() * 0.4, 2), state: "active", incident: null });
  }
  for (const mi of incidents) {
    const p = permits.find((x) => x.id === mi.permit);
    if (p) p.incident = mi.id;
    const seg = SEG[mi.segment];
    Object.assign(mi, placeOn(mi.segment, seg.lengthKm * 0.45), { contractor: p?.holder ?? null });
  }
  permits.sort((x, y) => x.startsAt - y.startsAt);

  // ---- field jobs: the crews behind every repair and every order ----
  const CREWS = [["QNBN field team 1 (Doha)", "QNBN"], ["QNBN field team 2 (Lusail & north)", "QNBN"], ["QNBN field team 3 (south)", "QNBN"], ["Gulf FiberWorks splicing crew A", "Gulf FiberWorks"], ["Gulf FiberWorks splicing crew B", "Gulf FiberWorks"], ["Al Waab Civil Contracting", "Al Waab Civil Contracting"], ["Gulf MEP Services", "Gulf MEP Services"]];
  const TRAVEL = { Doha: [18, 45], "Lusail & the north-east": [28, 55], "Al Rayyan & the west": [25, 60], "Al Wakrah & the south": [30, 65], "Al Khor & Ras Laffan": [55, 95] };
  const jobs = [];
  let jobSeq = 52000;
  const job = (fields) => jobs.push({ id: `FJ-${yy}-${++jobSeq}`, ...fields });
  for (const t of tickets) {
    if (["customer"].includes(t.cause)) continue;
    const rand = seeded(hash(`job:${t.id}`));
    const [lo, hi] = TRAVEL[t.region] ?? [60, 120];
    const crew = t.cause === "power" ? CREWS[6] : ["excavation", "civil", "rodent"].includes(t.cause) ? pick(rand, [CREWS[3], CREWS[4], CREWS[5]]) : t.region.startsWith("Lusail") || t.region.startsWith("Al Khor") ? CREWS[1] : t.region.startsWith("Al Wakrah") ? CREWS[2] : CREWS[0];
    const dispatchedAt = t.openedAt + Math.round((8 + rand() * 25) * 60_000);
    const travelMin = Math.round(lo + rand() * (hi - lo));
    const arrivedAt = dispatchedAt + travelMin * 60_000;
    const completedAt = t.restoredAt ? Math.max(arrivedAt + 20 * 60_000, t.restoredAt - 5 * 60_000) : null;
    const type = { excavation: "Excavation repair and splicing", civil: "Splicing after civil damage", splice: "Closure re-entry and splicing", water: "Closure reseal", rodent: "Duct repair and splicing", power: "Generator and mains", odf: "ODF repatch", planned: "Planned splicing" }[t.cause];
    job({ kind: "repair", ticket: t.id, incident: t.incident ?? null, type, crew: crew[0], contractor: crew[1], region: t.region, segment: t.segment, dispatchedAt, arrivedAt: arrivedAt < end ? arrivedAt : null, completedAt: completedAt && completedAt < end ? completedAt : null, travelMin, workMin: completedAt ? Math.round((completedAt - arrivedAt) / 60_000) : null, status: completedAt && completedAt < end ? "done" : arrivedAt < end ? "on site" : "travelling" });
  }
  for (const o of orders.filter((x) => x.status !== "cancelled")) {
    const rand = seeded(hash(`ojob:${o.id}`));
    for (const st of o.stages ?? []) {
      const type = { Survey: "Site survey", "Civil works": "Civil works (ducts and chambers)", Splicing: "Splicing", "OTDR acceptance": "Bidirectional OTDR acceptance test" }[st.stage];
      if (!type) continue;
      const crew = st.stage === "Civil works" ? CREWS[5] : st.stage === "Splicing" ? pick(rand, [CREWS[3], CREWS[4]]) : o.region.startsWith("Lusail") || o.region.startsWith("Al Khor") ? CREWS[1] : o.region.startsWith("Al Wakrah") ? CREWS[2] : CREWS[0];
      const workMin = Math.round({ Survey: 90, "Civil works": 960, Splicing: 300, "OTDR acceptance": 120 }[st.stage] * (0.7 + rand() * 0.6));
      const done = st.at + workMin * 60_000 < end;
      job({ kind: "order", order: o.id, type, crew: crew[0], contractor: crew[1], region: o.region, segment: null, dispatchedAt: st.at, arrivedAt: st.at + 40 * 60_000, completedAt: done ? st.at + (40 + workMin) * 60_000 : null, travelMin: 40, workMin, status: done ? "done" : "on site" });
    }
  }

  // ---- revenue: 24 months by client and product ----
  const anchorDate = new Date(end + OFFSET);
  const revenue = [];
  const monthKeys = [];
  for (let m = 23; m >= 0; m--) monthKeys.push(new Date(Date.UTC(anchorDate.getUTCFullYear(), anchorDate.getUTCMonth() - m, 1)));
  monthKeys.forEach((first, index) => {
    const month = first.toISOString().slice(0, 7);
    const mid = first.getTime() + 14 * DAY;
    const next = Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 1);
    const rows = new Map();
    const row = (s) => {
      const key = `${s.client}|${s.product}`;
      if (!rows.has(key)) rows.set(key, { month, client: s.client, sector: CLIENT[s.client].sector, product: s.product, services: 0, mrc: 0, nrc: 0, credits: 0 });
      return rows.get(key);
    };
    for (const s of services) {
      if (s.activatedOn && s.activatedOn <= mid && (!s.ceasedOn || s.ceasedOn > mid)) {
        const r = row(s);
        r.services++;
        r.mrc += s.product === "GPON" ? Math.round(s.mrc * (0.8 + 0.2 * (index / 23))) : s.mrc;
      }
      if (s.activatedOn && s.activatedOn >= first.getTime() && s.activatedOn < next) row(s).nrc += s.nrc;
    }
    for (const t of tickets) if (t.openedAt >= first.getTime() && t.openedAt < next && t.creditQar) row(SERVICE[t.service]).credits += t.creditQar;
    if (first.getTime() < start - 15 * DAY) for (const r of rows.values()) r.credits = Math.round(r.mrc * 0.0022 * (0.5 + seeded(hash(`cr:${month}:${r.client}`))()));
    for (const r of rows.values()) revenue.push({ ...r, net: r.mrc + r.nrc - r.credits });
  });

  // ---- the clients' people (reached at the test contacts, Admin › Organisation: none outside the demo) and the sales pipeline ----
  const FIRST = ["Abdulla", "Ahmed", "Ali", "Hamad", "Jassim", "Khalid", "Mohammed", "Nasser", "Rashid", "Saad", "Saif", "Yousef", "Fahad", "Sultan", "Aisha", "Fatima", "Maryam", "Noora", "Hessa", "Sara", "Dana", "Latifa", "Shaikha", "Haya"];
  const LAST = ["Al-Kuwari", "Al-Marri", "Al-Mannai", "Al-Naimi", "Al-Kaabi", "Al-Hajri", "Al-Dosari", "Al-Mohannadi", "Al-Emadi", "Al-Khater", "Al-Ansari", "Al-Hammadi", "Al-Malki", "Al-Rumaihi", "Al-Kubaisi", "Al-Baker", "Al-Mulla", "Al-Suwaidi", "Al-Jaber", "Al-Sulaiti"];
  const INTL = ["Rajesh Menon", "Anita Pillai", "James Wilson", "Laura Bennett", "Mark Davies", "Ravi Shankar", "Deepa Nair", "Joseph Thomas", "Fiona Murray", "David Clarke", "Neha Gupta", "Arun Krishnan", "Rachel Adams", "Samir Haddad", "Rania Khoury", "Tarek Mansour", "Lina Saleh", "Youssef Farah"];
  const ROLES = [["NOC duty engineer", "technical"], ["Network architect", "technical"], ["Head of infrastructure", "technical"], ["Procurement manager", "commercial"], ["Commercial manager", "commercial"], ["Facilities and security officer", "technical"]];
  const contacts = [];
  for (const client of CLIENTS) {
    const rand = seeded(hash(`people:${client.id}`));
    if (client.contact) contacts.push({ id: client.contact, client: client.id, primary: true, fromPack: true });
    const extra = client.type === "Licensed operator (wholesale)" ? 4 : client.sector === "Government & security" ? 3 : 2;
    for (let i = 0; i < extra; i++) {
      const local = !["Hyperscaler", "International carrier"].includes(client.type) && rand() < 0.62;
      const name = local ? `${pick(rand, FIRST)} ${pick(rand, LAST)}` : pick(rand, INTL);
      const [role, kind] = ROLES[(i + Math.floor(rand() * ROLES.length)) % ROLES.length];
      // The draw that once made a phone number stays, so every later random draw (and every seeded record) is unchanged.
      rand();
      contacts.push({ id: `CT-${client.id.slice(4)}-${i + 1}`, client: client.id, name, role, kind, email: CLIENT_REACH.email || null, phone: CLIENT_REACH.phone || null, primary: !client.contact && i === 0 });
    }
  }
  const STAGES_SALES = [["Qualify", 0.2], ["Develop", 0.4], ["Propose", 0.6], ["Negotiate", 0.8]];
  const IDEAS = [["P2P-2", "Diverse route for the head office", 1], ["CO-CO", "Data-centre interconnect: two more pairs", 2], ["P2P-2", "New branch connectivity (6 sites)", 6], ["C2C-2", "Smart-city cabinet expansion (140 links)", 140], ["MBH", "5G densification batch (48 cell sites)", 48], ["P2P-2", "Disaster-recovery link to Doha South", 1], ["COLO", "Two more racks in West Bay CO", 2]];
  const opportunities = [];
  CLIENTS.filter((c) => ["Telecom operators", "Government & security", "Health", "Cloud & data centres", "Energy", "Finance", "Media & broadcast"].includes(c.sector)).forEach((client, i) => {
    const rand = seeded(hash(`opp:${client.id}`));
    const ideas = IDEAS.filter(([product]) => (client.type === "Licensed operator (wholesale)" ? ["MBH", "COLO", "CO-CO"] : client.sector === "Government & security" ? ["P2P-2", "C2C-2"] : ["P2P-2", "CO-CO"]).includes(product));
    const [product, title, n] = pick(rand, ideas);
    const q = quote({ product, distanceKm: 4 + rand() * 18, connections: n, education: client.education });
    const [stage, probability] = pick(rand, STAGES_SALES);
    opportunities.push({ id: `OP-${yy}-${String(201 + i).padStart(4, "0")}`, client: client.id, title: `${client.short}: ${title}`, product, connections: n, mrc: q.mrc, nrc: q.nrc, value: q.mrc * 12 + q.nrc, stage, probability, closeAt: end + (12 + Math.floor(rand() * 110)) * DAY, owner: "c_account_manager", source: pick(rand, ["Account plan", "RFP", "Client portal enquiry", "MWC Doha meeting", "Regulator programme"]) });
  });
  for (const o of orders.filter((x) => x.showcase && ["Feasibility", "Quoted", "Approved"].includes(x.stage))) opportunities.push({ id: `OP-${yy}-${String(300 + opportunities.length).padStart(4, "0")}`, client: o.client, title: o.title, product: o.product, connections: o.connections, mrc: o.mrc, nrc: o.nrc, value: o.quoteQar, stage: o.stage === "Approved" ? "Won" : "Propose", probability: o.stage === "Approved" ? 1 : 0.7, closeAt: o.orderedAt + 6 * DAY, owner: "c_account_manager", source: "Order", order: o.id });

  return { anchor, start, end, clients: CLIENTS, services, orders, tickets, incidents, permits, jobs, revenue, contacts, opportunities };
}
