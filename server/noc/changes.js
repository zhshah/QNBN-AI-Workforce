// The NOC's change calendar (Telecommunications edition): QNBN's planned works (server/qnbn.js), the Change Advisory
// Board's change requests on the network (DWDM firmware on the core ring, ODF re-terminations, splice closure re-entries,
// generator load tests and OLT card swaps, raised night by night, deterministically) and the change freezes around
// national and client events (MWC Doha, the Formula 1 Qatar Grand Prix, the Doha Forum, MOEHE's exams, Qatar National Day,
// match days at the stadiums) with the routes that serve them. The conflict rules, each with a severity and a reason in
// plain words: both paths of a critical circuit worked on at once (the most dangerous), two works on one ring the same
// night, works during a freeze, short notice (under the tariff's 2 Business Days or QNBN's own 10 working days) and a
// window outside 00:00-05:00. Every conflict comes with a proposed window: the next night in the maintenance window
// without a conflict. Planned works move with qnbn.rescheduleWork; change requests are moved in this module's own state.
import { EventEmitter } from "node:events";
import { NETWORK } from "../network-twin.js";
import { qnbn } from "../qnbn.js";
import { CLIENTS, DAY, H, dohaDay, dohaMidnight, isWorkingDay, workingDaysBetween } from "../qnbn-data.js";
import { rng } from "../qnbn-commercial.js";
import { TELECOM } from "../industry-telecom.js";
import { defineMessages, line, paragraphs, templates } from "../message-wording.js";
import { fill } from "../settings.js";
import { readJson, writeQueue } from "../store.js";
import { nocFile } from "./files.js";

const OFFSET = 3 * H;
// Lookups by IDs that come from people and the AI: without a prototype, "constructor" finds nothing.
const byId = (list) => Object.assign(Object.create(null), Object.fromEntries(list.map((x) => [x.id, x])));
const SITE = byId(NETWORK.sites);
const SEGMENT = byId(NETWORK.segments);
const CIRCUIT = byId(NETWORK.circuits);
const CLIENT = byId(CLIENTS);
const CLIENT_BY_CONTACT = Object.assign(Object.create(null), Object.fromEntries(CLIENTS.filter((c) => c.contact).map((c) => [c.contact, c])));
const CLIENT_BY_NAME = Object.assign(Object.create(null), Object.fromEntries(CLIENTS.map((c) => [c.name, c])));
const PACK = Object.assign(Object.create(null), Object.fromEntries(TELECOM.contacts.map((c) => [c.key, c])));
const clip = (text, max) => {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const plural = (n, word, many = `${word}s`) => `${Number(n).toLocaleString("en-US")} ${n === 1 ? word : many}`;
const fail = (status, message) => Object.assign(new Error(message), { status });
const uniq = (list) => [...new Set(list.filter(Boolean))];
const pick = (rand, list) => list[Math.floor(rand() * list.length) % list.length];
function weighted(rand, pairs) {
  const total = pairs.reduce((s, [, w]) => s + w, 0);
  let r = rand() * total;
  for (const [value, w] of pairs) if ((r -= w) <= 0) return value;
  return pairs.at(-1)[0];
}

// ---------- the rules ----------
export const MAINTENANCE_WINDOW = { startHour: 0, endHour: 5, label: "00:00–05:00" };
export const NOTICE = { tariffBusinessDays: 2, qnbnWorkingDays: 10, urgentHours: 48, source: "Tariffs: at least 2 Business Days' notice of a planned outage; QNBN's own standard: 10 working days for planned works, 48 hours for urgent preventive works, none for emergency repairs" };
export const SEVERITY_RANK = { critical: 4, high: 3, medium: 2, low: 1 };
export const RULES = {
  "protection-path": { severity: "critical", label: "Both paths of a critical circuit", short: "Both paths" },
  "same-ring": { severity: "high", label: "Two works on one ring the same night", short: "Same ring" },
  freeze: { severity: "high", label: "Works in a change freeze", short: "Freeze" },
  notice: { severity: "medium", label: "Short notice", short: "Notice" },
  window: { severity: "medium", label: "Outside the maintenance window", short: "Window" },
};
// The rings and chains whose sections protect each other: two works on one of them the same night leave it without a path.
export const RING_ORDER = ["Doha core ring", "North ring", "South ring", "North long-haul", "West long-haul", "North coast ring", "West coast route", "Salwa Road route"];
const RINGS = new Set(RING_ORDER);
const ROW_ORDER = [...RING_ORDER, "International", "Doha metro", "North spurs", "South spurs", "West spurs", "Data-centre feeders", "Venue feeders", "Customer feeders", "Central offices & POPs"];

// ---------- Doha time ----------
const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const local = (ms) => new Date(ms + OFFSET);
const pad = (n) => String(n).padStart(2, "0");
/** "01:30" in Doha. */
export const dohaTime = (ms) => `${pad(local(ms).getUTCHours())}:${pad(local(ms).getUTCMinutes())}`;
/** "Wed 25 Nov" in Doha. */
export const dohaDate = (ms) => `${WEEKDAY[local(ms).getUTCDay()]} ${local(ms).getUTCDate()} ${MONTH[local(ms).getUTCMonth()]}`;
/** The hour of the day in Doha, with fractions. */
export const dohaHours = (ms) => ((((ms + OFFSET) % DAY) + DAY) % DAY) / H;
/** A Doha day (YYYY-MM-DD) moved by `n` days. */
export const addDays = (day, n) => dohaDay(dohaMidnight(day) + n * DAY + 12 * H);
/** The night a moment belongs to, by the date of its evening (a 01:00 window on Thursday is the night of Wednesday). */
export const nightOf = (ms) => dohaDay(ms - 12 * H);
/** The night the NOC calls "tonight": the coming one, or the one under way before 06:00. */
export const tonightOf = (now) => (dohaHours(now) < 6 ? dohaDay(now - DAY) : dohaDay(now));
/** "Wed 25 → Thu 26 Nov". */
export function nightLabel(day) {
  const eve = local(dohaMidnight(day) + 12 * H);
  const morning = local(dohaMidnight(day) + 36 * H);
  return `${WEEKDAY[eve.getUTCDay()]} ${eve.getUTCDate()}${eve.getUTCMonth() === morning.getUTCMonth() ? "" : ` ${MONTH[eve.getUTCMonth()]}`} → ${WEEKDAY[morning.getUTCDay()]} ${morning.getUTCDate()} ${MONTH[morning.getUTCMonth()]}`;
}
/** "Thu 26 Nov 01:00–05:00", or "Wed 25 Nov 23:00 → Thu 26 Nov 01:00" across midnight. */
export const windowLabel = (start, end) => (dohaDay(start) === dohaDay(end) ? `${dohaDate(start)} ${dohaTime(start)}–${dohaTime(end)}` : `${dohaDate(start)} ${dohaTime(start)} → ${dohaDate(end)} ${dohaTime(end)}`);
/** The morning (00:00) a night's maintenance window opens on. */
const morningOf = (ms) => dohaMidnight(dohaDay(ms + 12 * H));
const iso = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);
const at = (text) => Date.parse(`${text}:00+03:00`);
/** Working days from the day of `from` to the day of `to`, as QNBN counts a notice (server/qnbn.js). */
export const noticeDays = (from, to) => workingDaysBetween(dohaMidnight(dohaDay(from)), dohaMidnight(dohaDay(to)));
function subWorkingDays(ms, n) {
  let t = ms;
  for (let k = 0, guard = 0; k < n && guard < 400; guard++) {
    t -= DAY;
    if (isWorkingDay(t)) k++;
  }
  return t;
}

// ---------- places, circuits and clients ----------
const cablesAt = (site) => NETWORK.segments.filter((s) => s.from === site || s.to === site);
const clientOfCircuit = (c) => CLIENT_BY_CONTACT[c.contact] ?? CLIENT_BY_NAME[c.client] ?? null;
const circuitsOn = (segments) => NETWORK.circuits.filter((c) => c.path.some((s) => segments.includes(s)) || c.protection?.some((s) => segments.includes(s)));
const ringsOf = (segments) => uniq(segments.map((id) => SEGMENT[id]?.ring)).filter((r) => RINGS.has(r));
const placeOf = (item) => (item.segment ? `${item.segment}` : SITE[item.site]?.name ?? item.site ?? "the network");
// The row a works item sits in on the calendar: its cable's ring, or the main ring of the site it is at.
function rowOf(item) {
  if (item.segment) return SEGMENT[item.segment]?.ring ?? "Central offices & POPs";
  const rings = uniq(cablesAt(item.site).map((s) => s.ring));
  return RING_ORDER.find((r) => rings.includes(r)) ?? (rings.includes("Doha metro") ? "Doha metro" : "Central offices & POPs");
}

// ---------- change freezes ----------
const FEEDER = { "SITE-ABA": "RY-ABA-01", "SITE-AJS": "WK-AJS-01", "SITE-THM": "MS-THM-01", "SITE-KIS": "RY-KIS-01", "SITE-ABS": "KH-ABS-01", "SITE-EDS": "RY-EDS-01", "SITE-LST": "LUS-STD-01" };
const STADIUMS = Object.keys(FEEDER);
const segmentsOfCircuits = (ids) => uniq(ids.flatMap((id) => [...(CIRCUIT[id]?.path ?? []), ...(CIRCUIT[id]?.protection ?? [])]));
const MWC = { segments: ["WB-DECC-01", "MS-DECC-01", "WB-MS-01"], sites: ["SITE-DECC"], circuits: ["MWC-DECC-A"], by: "GSMA · MWC Doha (venue technology)", detail: "the DECC halls, the keynote stage, broadcast and the operators' stands: both feeds into the venue and the Corniche trunk behind them" };
const F1 = { segments: ["LUS-WB-02", "LUS-RY-01"], sites: ["CO-LS"], circuits: ["OOR-5G-LUS", "VFQ-LUS-06"], by: "Lusail International Circuit · the operators' event capacity", detail: "broadcast feeds and the operators' event capacity at Lusail International Circuit ride the two Lusail trunks" };
const FORUM = { segments: segmentsOfCircuits(["UGN-MOFA-07"]), sites: ["CO-WB"], circuits: ["UGN-MOFA-07"], clients: ["ACC-MOFA"], by: "Ministry of Foreign Affairs (IT infrastructure)", detail: "MoFA's protected circuits on the Doha core ring and the Sheraton Grand Doha in West Bay: no field work and two independent paths for the whole week" };
const EXAMS = { segments: segmentsOfCircuits(["MOEHE-SCH-N1"]), sites: ["POP-UMS"], circuits: ["MOEHE-SCH-N1"], clients: ["ACC-MOEHE"], by: "Ministry of Education and Higher Education", detail: "the schools network and the exam centres' circuits (Lusail, Umm Salal and the north) carry the exam papers' secure distribution and the results systems" };
// Dated events (their own calendars); Qatar National Day and the match days are added for every year below.
const EVENTS = [
  { id: "FZ-MWC-2025", kind: "event", title: "MWC Doha 2025", start: "2025-11-22T00:00", end: "2025-11-28T06:00", when: "show days 25–27 November at the DECC", ...MWC },
  { id: "FZ-F1-2025", kind: "event", title: "Formula 1 Qatar Grand Prix 2025", start: "2025-11-27T00:00", end: "2025-12-01T06:00", when: "race weekend 28–30 November", ...F1 },
  { id: "FZ-DF-2025", kind: "conference", title: "Doha Forum 2025 (MoFA)", start: "2025-12-04T00:00", end: "2025-12-09T06:00", when: "6–7 December", ...FORUM },
  { id: "FZ-MOEHE-M1-2026", kind: "exams", title: "MOEHE mid-semester exams", start: "2026-10-12T18:00", end: "2026-10-22T14:00", when: "13–22 October", ...EXAMS },
  { id: "FZ-MWC-2026", kind: "event", title: "MWC Doha 2026", start: "2026-11-05T00:00", end: "2026-11-11T06:00", when: "build-up from 5 November, show days 8–10 November at the DECC", ...MWC },
  { id: "FZ-F1-2026", kind: "event", title: "Formula 1 Qatar Grand Prix 2026", start: "2026-11-26T00:00", end: "2026-11-30T06:00", when: "race weekend 27–29 November, the race on Sunday 29th at 19:00", ...F1 },
  { id: "FZ-DF-2026", kind: "conference", title: "Doha Forum 2026 (MoFA)", start: "2026-12-03T00:00", end: "2026-12-08T06:00", when: "5–6 December at the Sheraton Grand Doha, partner day on the 7th", ...FORUM },
  { id: "FZ-MOEHE-S1-2026", kind: "exams", title: "MOEHE first-semester exams", start: "2026-12-05T18:00", end: "2026-12-15T14:00", when: "grades 1–12, 6–15 December", ...EXAMS },
  { id: "FZ-MOEHE-MU-2027", kind: "exams", title: "MOEHE first-semester make-up exams", start: "2027-01-16T18:00", end: "2027-01-26T14:00", when: "17–26 January", ...EXAMS },
  { id: "FZ-MOEHE-M2-2027", kind: "exams", title: "MOEHE second-semester mid-term exams", start: "2027-03-20T18:00", end: "2027-03-30T14:00", when: "21–30 March", ...EXAMS },
];
const KICK_OFF = ["17:30", "19:00", "20:00"];

function freezeRecord(f) {
  // A stadium's freeze covers the circuits its feeder carries; the others name theirs.
  const riding = f.kind === "match" ? NETWORK.circuits.filter((c) => c.path.some((s) => f.segments.includes(s))).map((c) => c.id) : [];
  const circuits = uniq([...(f.circuits ?? []), ...riding]);
  const clients = uniq([...(f.clients ?? []), ...circuits.map((id) => CIRCUIT[id] && clientOfCircuit(CIRCUIT[id])?.id)]);
  return {
    id: f.id,
    kind: f.kind,
    title: f.title,
    detail: f.scope === "national" ? f.detail : `${f.when ? `${f.when[0].toUpperCase()}${f.when.slice(1)}: ` : ""}${f.detail}`,
    start: typeof f.start === "number" ? f.start : at(f.start),
    end: typeof f.end === "number" ? f.end : at(f.end),
    scope: f.scope ?? "routes",
    segments: f.segments ?? [],
    sites: f.sites ?? [],
    circuits,
    clients,
    requestedBy: f.by,
  };
}

/** The national change freeze of Qatar National Day (18 December), every year. */
const nationalDay = (year) => ({ id: `FZ-QND-${year}`, kind: "national", scope: "national", title: `Qatar National Day ${year}`, start: `${year}-12-16T00:00`, end: `${year}-12-20T06:00`, detail: "National change freeze from 16 to 20 December: only emergency repairs, with the duty NOC manager's approval (the parade on the Corniche, Darb Al Saai in Umm Salal and the celebrations across Qatar)", by: "QNBN NOC (national calendar)" });

/** Match days at the stadiums: one or two a week, on Thursday, Friday or Saturday evening (deterministic per week). */
function matchDays(from, to) {
  const out = [];
  let week = dohaMidnight(dohaDay(from));
  week -= local(week).getUTCDay() * DAY;
  for (; week < to; week += 7 * DAY) {
    const day0 = dohaDay(week + 12 * H);
    const rand = rng(`match:${day0}`);
    const count = rand() < 0.55 ? 2 : 1;
    const offsets = [4, 5, 6].sort(() => rand() - 0.5).slice(0, count).sort();
    const used = new Set();
    for (const offset of offsets) {
      let stadium = pick(rand, STADIUMS);
      if (used.has(stadium)) stadium = STADIUMS[(STADIUMS.indexOf(stadium) + 3) % STADIUMS.length];
      used.add(stadium);
      const date = addDays(day0, offset);
      const kickOff = pick(rand, KICK_OFF);
      out.push({ id: `FZ-MD-${date.replace(/-/g, "")}-${stadium.replace("SITE-", "")}`, kind: "match", title: `Match day · ${SITE[stadium].name}`, start: dohaMidnight(date), end: dohaMidnight(date) + DAY + 3 * H, when: `kick-off ${kickOff} on ${dohaDate(dohaMidnight(date) + 12 * H)}`, detail: "venue operations, the broadcast compound and the operators' small cells: no works on the stadium's feeder from 00:00 on match day until 03:00 after the final whistle", segments: [FEEDER[stadium]], sites: [stadium], by: "Supreme Committee for Delivery & Legacy (venue operations)" });
    }
  }
  return out;
}

/** Every change freeze that overlaps [from, to] (epoch ms), in time order. */
export function freezesBetween(from, to) {
  const years = uniq([new Date(from + OFFSET).getUTCFullYear(), new Date(to + OFFSET).getUTCFullYear()]);
  const defs = [...EVENTS, ...years.map(nationalDay), ...matchDays(from, to)];
  return defs
    .map(freezeRecord)
    .filter((f) => f.start < to && f.end > from)
    .sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
}

/** Whether a freeze covers this works item: a national one covers all but emergency repairs; the others the works on
 * their routes and at their sites (a central office's own works count only where the freeze names the site). */
export function freezeApplies(f, item) {
  if (item.urgency === "emergency") return false;
  if (f.scope === "national") return true;
  if (item.level === "site") return Boolean(item.site && f.sites.includes(item.site));
  return item.segments.some((s) => f.segments.includes(s));
}

// ---------- the Change Advisory Board's change requests ----------
const COS = ["CO-WB", "CO-MS", "CO-RY", "CO-LS", "CO-WK", "CO-KH"];
const ROADMS = ["CO-WB", "CO-MS", "CO-RY", "CO-LS"];
const CLOSURES = NETWORK.closures.reduce((m, c) => ((m[c.segment] ??= []).push(c), m), Object.create(null));
// The OLTs that serve the most homes (fibre-to-the-home hubs).
const GPON_HUBS = (() => {
  const homes = Object.create(null);
  for (const h of NETWORK.hexes) homes[h.hub] = (homes[h.hub] ?? 0) + h.homes;
  return Object.entries(homes)
    .filter(([id, n]) => SITE[id] && n >= 6000)
    .sort((a, b) => b[1] - a[1])
    .map(([id, n]) => ({ id, homes: n }));
})();
// Where splice closures are re-entered: the busier the cable (and the trunks most), the likelier.
const SPLICEABLE = NETWORK.segments
  .filter((s) => s.tier !== "access" && CLOSURES[s.id]?.length)
  .map((s) => [s, (1 + circuitsOn([s.id]).length) ** 0.7 * (s.tier === "trunk" ? 2 : s.tier === "long-haul" ? 1.1 : 0.9)]);
export const CHANGE_TYPES = {
  dwdm: { label: "DWDM firmware upgrade", weight: 0.17, team: "Transmission engineering (core & DWDM)", implementer: "QNBN transmission engineering, the vendor's support centre on the bridge", impact: "At risk", rollback: "Reload the previous release from the standby controller (about 12 minutes per shelf)", mop: "TX" },
  odf: { label: "ODF re-termination", weight: 0.2, team: "Central office operations", implementer: "QNBN field team 1 (Doha) with Gulf FiberWorks", impact: "Service-affecting", rollback: "Re-patch to the old frame from the cross-connect record (the old patch cords stay in place until the OTDR test passes)", mop: "CO" },
  splice: { label: "Splice closure re-entry", weight: 0.3, team: "Fibre maintenance", implementer: "Gulf FiberWorks splicing crew B", impact: "Service-affecting", rollback: "Close and seal the closure on the existing splices; protected circuits stay on their diverse route until the OTDR test passes", mop: "FM" },
  generator: { label: "Generator load test", weight: 0.15, team: "Central office facilities", implementer: "Gulf MEP Services with the CO facilities team", impact: "At risk", rollback: "Transfer back to the mains at once; the UPS and the batteries carry the load during the transfer", mop: "PW" },
  olt: { label: "OLT card swap", weight: 0.18, team: "Access network engineering (GPON)", implementer: "Access engineering with QNBN field team 2", impact: "Service-affecting", rollback: "Re-seat the old line card (kept in the shelf's spare slot) and restore its configuration from the EMS backup", mop: "AN" },
};
// The seed of the change requests (deterministic: the same nights give the same changes on every start).
const CAB_SEED = "cab-v336";

/** One change request as the team raised it (its times; what the CAB and the notices did depends on when you look). */
function draftChange(night, k, rand, force = {}) {
  const code = force.code ?? weighted(rand, Object.entries(CHANGE_TYPES).map(([key, v]) => [key, v.weight]));
  const morning = dohaMidnight(addDays(night, 1));
  const year = night.slice(0, 4);
  const dayOfYear = Math.round((dohaMidnight(night) - dohaMidnight(`${year}-01-01`)) / DAY) + 1;
  const d = { id: `CR-${year.slice(2)}-${1000 + dayOfYear * 3 + k}`, code, site: null, segment: null, closure: null };
  let startHour;
  let hours;
  if (code === "dwdm") {
    d.site = pick(rand, ROADMS);
    startHour = rand() < 0.3 ? 2 : 1;
    hours = 3.5;
    d.title = `DWDM firmware upgrade at ${SITE[d.site].name} (${rowOf({ site: d.site })} node)`;
    d.detail = `The ROADM shelves at ${SITE[d.site].name} are upgraded one at a time to the vendor's current long-term release; the wavelengths through the node switch to the other side of the ring while each shelf restarts (about 6 minutes).`;
    d.segments = cablesAt(d.site).map((s) => s.id);
  } else if (code === "odf") {
    d.site = pick(rand, COS);
    const cable = pick(rand, cablesAt(d.site).filter((s) => s.tier !== "access"));
    const rack = `ODF-${pad(2 + Math.floor(rand() * 9))}`;
    d.segment = cable.id;
    startHour = 1;
    hours = 3;
    d.title = `ODF re-termination at ${SITE[d.site].name}: ${cable.id} to the new ${rack} panel`;
    d.detail = `Fibres 1–${Math.min(cable.fibres, 96)} of ${cable.id} (${cable.name}) move from the old frame to ${rack} in ${SITE[d.site].name}: each patched service drops for up to 15 minutes while it is moved, then an OTDR test.`;
    d.segments = [cable.id];
  } else if (code === "splice") {
    const seg = force.segment ? SEGMENT[force.segment] : weighted(rand, SPLICEABLE);
    const closure = pick(rand, CLOSURES[seg.id]);
    d.segment = seg.id;
    d.closure = closure.id;
    startHour = force.startHour ?? (rand() < 0.5 ? 0.5 : 1);
    hours = rand() < 0.5 ? 3 : 4;
    d.title = `Splice closure re-entry ${closure.id} on ${seg.id} (${closure.manhole})`;
    d.detail = `Re-enter splice closure ${closure.id} at ${closure.km} km on ${seg.name} to re-splice the high-loss fibres the RFTS found: unprotected circuits on the cable drop while the closure is open, protected ones run on their diverse route.`;
    d.segments = [seg.id];
  } else if (code === "generator") {
    d.site = pick(rand, COS);
    startHour = rand() < 0.4 ? -1 : 1;
    hours = 2;
    d.title = `Generator load test at ${SITE[d.site].name}`;
    d.detail = `The standby generator carries ${SITE[d.site].name}'s live load for 2 hours (the quarterly test): the colocated operators' equipment runs on it, and a failed transfer would put the site on its batteries.`;
    d.segments = cablesAt(d.site).map((s) => s.id);
  } else {
    const hub = pick(rand, GPON_HUBS);
    d.site = hub.id;
    startHour = 2;
    hours = 1.5;
    d.title = `OLT line card swap at ${SITE[d.site].name} (shelf 1, slot ${3 + Math.floor(rand() * 12)})`;
    d.detail = `A failing 16-port GPON line card is replaced with a spare from the central store: about ${(Math.max(1, Math.round(hub.homes / 1800)) * 100).toLocaleString("en-US")} homes on its PON ports lose service for 15–20 minutes (the operators' GPON wholesale).`;
    d.segments = [];
  }
  d.startHour = startHour;
  d.start = morning + Math.round(startHour * H);
  d.end = d.start + Math.round(hours * H);
  // Most changes are raised two to four weeks ahead; some late, a few the day before.
  const roll = rand();
  const lead = roll < 0.07 ? 1 : roll < 0.27 ? 4 + Math.floor(rand() * 5) : 11 + Math.floor(rand() * 8);
  d.raisedAt = subWorkingDays(dohaMidnight(dohaDay(d.start)), lead) + Math.round((9 + rand() * 6) * H);
  d.level = code === "odf" || code === "splice" ? "segment" : "site";
  return d;
}

/** The change requests raised for a night (none, one or two, and now and then a second team's on the same circuit). */
export function nightChanges(night, seed = CAB_SEED) {
  const rand = rng(`${seed}:${night}`);
  const r = rand();
  const count = r < 0.28 ? 0 : r < 0.8 ? 1 : 2;
  const out = [];
  for (let k = 0; k < count; k++) out.push(draftChange(night, out.length, rand));
  // Teams raise their changes independently: now and then one lands on the protection path of a critical circuit whose
  // working path another change opens the same night. That is the clash the calendar is for.
  const first = out.find((c) => c.level === "segment");
  if (first && rand() < 0.4) {
    const circuit = NETWORK.circuits.find((c) => c.criticality === "critical" && c.protection?.length && c.path.includes(first.segment) && !c.protection.includes(first.segment));
    const options = circuit?.protection.filter((s) => !circuit.path.includes(s) && CLOSURES[s]?.length) ?? [];
    if (options.length) out.push(draftChange(night, out.length, rand, { code: "splice", segment: pick(rand, options), startHour: first.startHour + 0.5 }));
  }
  return out;
}

/** The CAB's weekly meeting (Tuesday 10:00) at or after a moment. */
function nextCab(ms) {
  let t = dohaMidnight(dohaDay(ms)) + 10 * H;
  for (let i = 0; i < 9 && (local(t).getUTCDay() !== 2 || t < ms); i++) t += DAY;
  return t;
}
const cabRef = (t) => {
  const y = local(t).getUTCFullYear();
  const week = Math.ceil((Math.round((dohaMidnight(dohaDay(t)) - dohaMidnight(`${y}-01-01`)) / DAY) + 1) / 7);
  return `CAB-${String(y).slice(2)}-${pad(week)}`;
};
const dayAt = (ms, hour) => dohaMidnight(dohaDay(ms)) + Math.round(hour * H);

/** A change request at a moment: what the CAB decided by then, whether the clients were told, and any move from the console. */
function changeAt(d, now, override = null) {
  const kind = CHANGE_TYPES[d.code];
  const cabAt = nextCab(d.raisedAt);
  // A change the weekly CAB cannot see before its window is an urgent change: the duty NOC manager approves it.
  const urgent = cabAt > d.start - DAY;
  const approvedAt = urgent ? d.raisedAt + 2 * H : cabAt;
  const cab = urgent
    ? { ref: null, at: iso(approvedAt), by: "Duty NOC manager", status: approvedAt <= now ? "Approved (urgent change)" : "Awaiting the duty NOC manager" }
    : { ref: cabRef(cabAt), at: iso(cabAt), by: "Change Advisory Board", status: cabAt <= now ? "Approved" : "Awaiting CAB" };
  const moved = override?.start ? override : null;
  const start = moved ? moved.start : d.start;
  const end = moved ? moved.end : d.end;
  // Rania sends the notices 10 working days ahead (at once when the change is approved later than that).
  const plannedNotice = urgent ? approvedAt + H : Math.max(approvedAt + H, dayAt(subWorkingDays(dohaMidnight(dohaDay(start)), NOTICE.qnbnWorkingDays), 10));
  const sentNotice = override?.notifiedAt ?? (moved ? null : plannedNotice <= now ? plannedNotice : null);
  return {
    id: d.id,
    source: "cab",
    kind: "change",
    code: d.code,
    type: kind.label,
    title: d.title,
    detail: d.detail,
    level: d.level,
    segment: d.segment,
    site: d.site,
    closure: d.closure,
    segments: d.segments,
    start,
    end,
    status: moved ? "Rescheduled" : cab.status,
    urgency: urgent ? "urgent" : "planned",
    cab,
    raisedAt: d.raisedAt,
    team: kind.team,
    implementer: kind.implementer,
    crew: kind.implementer,
    mop: `MOP-${kind.mop}-${d.id.slice(3)}`,
    rollback: kind.rollback,
    impact: kind.impact,
    notifiedAt: sentNotice,
    noticePlannedAt: moved && !override?.notifiedAt ? Math.max(now, dayAt(subWorkingDays(dohaMidnight(dohaDay(start)), NOTICE.qnbnWorkingDays), 10)) : plannedNotice,
    moved: moved ? { by: moved.by ?? null, at: iso(moved.at), reason: moved.reason ?? null, from: { start: iso(moved.was?.start), end: iso(moved.was?.end) } } : null,
  };
}

/** A change request as its team raised it, from its ID alone (CR-YY-NNNN numbers a night's requests by the day of the year). */
function draftOf(id, seed = CAB_SEED) {
  const m = /^CR-(\d{2})-(\d{4,})$/.exec(String(id ?? ""));
  if (!m) return null;
  const night = addDays(`20${m[1]}-01-01`, Math.floor((Number(m[2]) - 1000) / 3) - 1);
  return nightChanges(night, seed).find((d) => d.id === id) ?? null;
}

/**
 * The change requests raised by `now` for the nights from `first` (inclusive), with the console's moves applied; a change
 * request the NOC moved comes with them wherever it went (its night of origin may be outside these nights).
 */
export function changeRequests({ first, nights = 14, now = Date.now(), overrides = {}, seed = CAB_SEED } = {}) {
  const out = [];
  const seen = new Set();
  for (let i = -1; i < nights; i++) {
    for (const d of nightChanges(addDays(first, i), seed)) {
      if (d.raisedAt > now) continue;
      seen.add(d.id);
      out.push(finishItem(changeAt(d, now, overrides[d.id] ?? null)));
    }
  }
  for (const [id, o] of Object.entries(overrides)) {
    if (seen.has(id) || !o?.start) continue;
    const d = draftOf(id, seed);
    if (d && d.raisedAt <= now) out.push(finishItem(changeAt(d, now, o)));
  }
  return out;
}

/** QNBN's planned works (qnbn.works' items) as calendar items, with the notices and window trims kept here applied. */
export function worksItem(w, overrides = {}) {
  const o = overrides[w.id] ?? {};
  const segment = w.segment && SEGMENT[w.segment] ? w.segment : null;
  const site = segment ? null : (w.site ?? null);
  let start = Date.parse(w.windowStartAt);
  let end = Date.parse(w.windowEndAt);
  // A window the NOC kept inside 00:00-05:00 (qnbn moves works by whole days, so the hours are kept here).
  if (o.trim && Number.isFinite(o.trim.startOffset) && Number.isFinite(o.trim.endOffset)) {
    const m = morningOf(start);
    [start, end] = [m + o.trim.startOffset, m + o.trim.endOffset];
  }
  const down = w.servicesDown ?? 0;
  const affected = w.servicesAffected ?? 0;
  return finishItem({
    id: w.id,
    source: "qnbn",
    kind: "works",
    code: "works",
    type: w.type,
    title: w.title,
    detail: `${w.type} by ${w.crew ?? "the field team"}${w.permit ? ` under dig permit ${w.permit}` : ""}. ${affected ? `${plural(affected, "service")} on it: ${down ? `${plural(down, "service")} expected to see up to ${w.expectedOutageMin ?? 0} minutes' interruption, ` : ""}${plural(Math.max(0, affected - down), "protected service")} on their diverse route.` : "No client service on it."}`,
    level: segment ? "segment" : "site",
    segment,
    site,
    closure: null,
    segments: segment ? [segment] : site ? cablesAt(site).map((s) => s.id) : [],
    start,
    end,
    status: w.status,
    urgency: w.emergency ? "emergency" : "planned",
    cab: { ref: null, at: null, by: w.approvedBy ?? "Duty NOC manager", status: w.status === "Planned" ? "Approved · notice not sent yet" : `Approved by ${w.approvedBy ?? "the duty NOC manager"}` },
    raisedAt: null,
    team: "QNBN planned works (field operations)",
    implementer: w.crew ?? null,
    crew: w.crew ?? null,
    permit: w.permit ?? null,
    mop: null,
    rollback: "Stop and close the works at the step reached; protected circuits stay on their diverse route until the OTDR test passes",
    impact: down ? "Service-affecting" : "At risk",
    notifiedAt: w.notifiedAt ? Date.parse(w.notifiedAt) : (o.noticeSentAt ?? null),
    noticePlannedAt: null,
    servicesAffected: affected,
    servicesDown: down,
    expectedOutageMin: w.expectedOutageMin ?? 0,
    clientIds: w.clients ?? [],
    moved: w.rescheduledAt ? { by: null, at: w.rescheduledAt, reason: null, from: null } : null,
  });
}

/** The fields every calendar item has: its rings, its row, its night and window in words. */
function finishItem(item) {
  const row = rowOf(item);
  // A site's own works sit on its home ring (the ring of the row it is in), not on every cable that ends there.
  const rings = item.level === "site" ? (RINGS.has(row) && (item.segments ?? []).length ? [row] : []) : ringsOf(item.segments ?? []);
  return { ...item, rings, row, night: nightOf(item.start), window: windowLabel(item.start, item.end), where: placeOf(item) };
}

// ---------- the conflicts ----------
const FINISHED = new Set(["Cancelled", "Completed", "Overran"]);
/** Whether an item still counts: not cancelled or finished, and its window not over. */
export const isLive = (item, now) => item.end > now && !FINISHED.has(item.status);
const overlaps = (a, b) => a.start < b.end && b.start < a.end;
const pathOnly = (c) => c.path.filter((s) => !c.protection.includes(s));
const protectionOnly = (c) => c.protection.filter((s) => !c.path.includes(s));
const lower = (text) => (/^[A-Z]{2}/.test(text) ? text : `${text.charAt(0).toLowerCase()}${text.slice(1)}`);
const short = (item) => `${item.id} (${lower(item.type)} ${item.segment ? `on ${item.segment}` : `at ${SITE[item.site]?.name ?? item.site}`}, ${dohaTime(item.start)}–${dohaTime(item.end)})`;

function conflict(rule, items, { severity = RULES[rule].severity, title, reason, circuits = [], ring = null, freeze = null, id = null }) {
  const ids = items.map((i) => i.id);
  return { id: id ?? `${rule}:${[...ids].sort().join("+")}${freeze ? `:${freeze}` : ""}`, rule, label: RULES[rule].label, severity, items: ids, night: items[0].night, nightLabel: nightLabel(items[0].night), title, reason, circuits, ring, freeze };
}
const clientName = (c) => clientOfCircuit(c)?.short ?? c.client;
const listText = (parts) => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`);

/** The critical circuits that lose both paths when `a` and `b` work at the same time: [{ circuit, working, protection }]. */
function bothPaths(a, b, circuits) {
  if (a.level !== "segment" || b.level !== "segment" || a.id === b.id || !overlaps(a, b)) return [];
  const out = [];
  for (const c of circuits) {
    if (c.criticality !== "critical" || !c.protection?.length) continue;
    const p = pathOnly(c);
    const q = protectionOnly(c);
    if (a.segments.some((s) => p.includes(s)) && b.segments.some((s) => q.includes(s))) out.push({ circuit: c, working: a, protection: b });
    else if (b.segments.some((s) => p.includes(s)) && a.segments.some((s) => q.includes(s))) out.push({ circuit: c, working: b, protection: a });
  }
  return out;
}

/** The conflicts between two works items: both paths of a critical circuit at once, or two works on one ring the same night. */
function pairConflicts(a, b, ctx) {
  if (a.id === b.id) return [];
  const hits = bothPaths(a, b, ctx.circuits);
  if (hits.length) {
    const { circuit: c, working, protection } = hits[0];
    const more = hits.length - 1;
    return [
      conflict("protection-path", [a, b], {
        title: `Both paths of ${c.id}${more ? ` and ${plural(more, "more critical circuit")}` : ""}`,
        reason: `${c.id} (${clientName(c)}, critical) runs on ${working.segments.filter((s) => c.path.includes(s)).join(", ")}, where ${short(working)}; its protection path ${c.protection.join(" → ")} is opened by ${short(protection)}. Both paths are open at the same time${more ? `, and so are those of ${plural(more, "more critical circuit")} (${listText(hits.slice(1, 5).map((h) => `${h.circuit.id}, ${clientName(h.circuit)}`))}${more > 4 ? "…" : ""})` : ""}: one mistake on either job takes ${more ? "them" : "it"} down.`,
        circuits: hits.map((h) => h.circuit.id),
      }),
    ];
  }
  const ring = a.night === b.night ? a.rings.find((r) => b.rings.includes(r)) : null;
  return ring ? [ringConflict(ring, [a, b])] : [];
}

/** Two or more works on one ring the same night: one conflict for the ring and the night, listing them all. */
function ringConflict(ring, items) {
  const list = [...items].sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  return conflict("same-ring", list, {
    id: `same-ring:${list[0].night}:${ring.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
    title: `${list.length === 2 ? "Two" : list.length === 3 ? "Three" : list.length === 4 ? "Four" : list.length} works on the ${ring}`,
    reason: `${listText(list.map(short))} are ${list.length > 2 ? "all " : "both "}on the ${ring} the night of ${nightLabel(list[0].night)}: with one section open, a fault on another leaves the ring's circuits without a path. Keep one and move the ${list.length > 2 ? "others" : "other"}.`,
    ring,
  });
}

/** Whether a works item gives the notice it needs, as a conflict when it does not. */
function noticeConflict(item, now) {
  if (item.urgency === "emergency") return null;
  if (item.urgency === "urgent") {
    const hours = Math.max(0, Math.round(((item.start - (item.notifiedAt ?? now)) / H) * 10) / 10);
    if (hours >= NOTICE.urgentHours) return null;
    return conflict("notice", [item], { title: `${item.id}: ${hours} hours' notice`, reason: `${item.id} is an urgent change: urgent preventive works need 48 hours' notice, and ${item.notifiedAt ? `the clients were told ${hours} hours ahead` : `only ${hours} hours are left and the clients have not been told yet`}.` });
  }
  if (item.notifiedAt) {
    const days = noticeDays(item.notifiedAt, item.start);
    if (days >= NOTICE.qnbnWorkingDays) return null;
    const tariff = days < NOTICE.tariffBusinessDays;
    return conflict("notice", [item], {
      severity: tariff ? "high" : "medium",
      title: `${item.id}: ${plural(days, "working day")}' notice`,
      reason: tariff ? `${item.id} was notified on ${dohaDate(item.notifiedAt)} with ${plural(days, "business day")}' notice: below the tariff's minimum of 2 Business Days (QNBN's own standard is 10 working days).` : `${item.id} was notified on ${dohaDate(item.notifiedAt)} with ${plural(days, "working day")}' notice: QNBN's own standard is 10 (the tariff's minimum is 2 Business Days). A client may object once with a reason, and QNBN then proposes another window.`,
    });
  }
  const left = noticeDays(now, item.start);
  if (left >= NOTICE.qnbnWorkingDays) return null;
  const tariff = left < NOTICE.tariffBusinessDays;
  return conflict("notice", [item], { severity: tariff ? "high" : "medium", title: `${item.id}: clients not told yet`, reason: `The clients have not been told about ${item.id}, and only ${plural(left, tariff ? "business day" : "working day")} ${left === 1 ? "is" : "are"} left before the window: ${tariff ? "below the tariff's minimum of 2 Business Days" : "QNBN gives 10 working days"}.` });
}

/** Whether a works item stays inside the maintenance window (00:00-05:00), as a conflict when it does not. */
function windowConflict(item) {
  if (item.urgency === "emergency") return null;
  const m = morningOf(item.start);
  const open = m + MAINTENANCE_WINDOW.startHour * H;
  const close = m + MAINTENANCE_WINDOW.endHour * H;
  const inside = Math.max(0, Math.min(item.end, close) - Math.max(item.start, open));
  const minutes = Math.round((item.end - item.start - inside) / 60_000);
  if (minutes <= 0) return null;
  return conflict("window", [item], { severity: minutes > 30 ? "medium" : "low", title: `${item.id} runs ${dohaTime(item.start)}–${dohaTime(item.end)}`, reason: `${item.id} runs ${dohaTime(item.start)}–${dohaTime(item.end)}: ${minutes} minutes outside QNBN's maintenance window (00:00–05:00), when ${item.start < open ? "the evening's traffic is still high" : "the morning's traffic is already building"}.` });
}

/** The conflicts of one works item on its own: the freezes it falls in, its notice and its window. */
function itemConflicts(item, ctx) {
  const out = [];
  for (const f of ctx.freezes) {
    if (!(f.start < item.end && f.end > item.start) || !freezeApplies(f, item)) continue;
    out.push(
      conflict("freeze", [item], {
        freeze: f.id,
        title: `${item.id} in the ${f.title} freeze`,
        reason: f.scope === "national" ? `${item.id} falls in the national change freeze for ${f.title} (${windowLabel(f.start, f.end)}): only emergency repairs are allowed, with the duty NOC manager's approval.` : `${item.id} works ${item.segment ? `on ${item.segment}` : `at ${SITE[item.site]?.name ?? item.site}`} during the ${f.title} change freeze (${windowLabel(f.start, f.end)}): ${lower(f.detail)}.`,
      }),
    );
  }
  const notice = noticeConflict(item, ctx.now);
  if (notice) out.push(notice);
  const window = windowConflict(item);
  if (window) out.push(window);
  return out;
}

const bySeverity = (a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || a.night.localeCompare(b.night) || a.id.localeCompare(b.id);

/** Every conflict among the live works items, the most dangerous first. */
export function detectConflicts(items, { freezes = [], circuits = NETWORK.circuits, now = Date.now() } = {}) {
  const live = items.filter((i) => isLive(i, now));
  const ctx = { freezes, circuits, now };
  const out = new Map();
  const pairs = new Set();
  for (let i = 0; i < live.length; i++) {
    for (let j = i + 1; j < live.length; j++) {
      if (!bothPaths(live[i], live[j], circuits).length) continue;
      for (const c of pairConflicts(live[i], live[j], ctx)) out.set(c.id, c);
      pairs.add(`${live[i].id}|${live[j].id}`).add(`${live[j].id}|${live[i].id}`);
    }
  }
  // One conflict per ring and night with every works item on it (two that already clash on a circuit's paths say it all).
  const groups = new Map();
  for (const item of live) for (const ring of item.rings) (groups.get(`${item.night}|${ring}`) ?? groups.set(`${item.night}|${ring}`, []).get(`${item.night}|${ring}`)).push(item);
  for (const [key, list] of groups) {
    if (list.length < 2 || (list.length === 2 && pairs.has(`${list[0].id}|${list[1].id}`))) continue;
    const c = ringConflict(key.split("|")[1], list);
    out.set(c.id, c);
  }
  for (const item of live) for (const c of itemConflicts(item, ctx)) out.set(c.id, c);
  return [...out.values()].sort(bySeverity);
}

// ---------- the proposed windows ----------
const moveCost = (i) => (i.urgency === "emergency" ? Infinity : i.source === "qnbn" ? (i.notifiedAt ? 3 : 2) : String(i.cab?.status ?? "").startsWith("Approved") ? 1 : 0);
// The one that stays: the costliest to move (notified planned works before approved changes), then the one raised first.
const keepOrder = (a, b) => moveCost(b) - moveCost(a) || (a.raisedAt ?? a.notifiedAt ?? 0) - (b.raisedAt ?? b.notifiedAt ?? 0) || a.id.localeCompare(b.id);
/** Which items of a conflict move: never an emergency repair; of two or more works, all but the one that stays. */
export function moversOf(c, byId) {
  const list = c.items.map((id) => byId[id]).filter(Boolean);
  if (list.length === 1) return moveCost(list[0]) === Infinity ? [] : list;
  return [...list].sort(keepOrder).slice(1).filter((i) => moveCost(i) !== Infinity).reverse();
}
/** The first item of a conflict to move (see moversOf), or null. */
export const moverOf = (c, byId) => moversOf(c, byId)[0] ?? null;
// A moved item is notified again: QNBN's 10 working days for planned works, 48 hours for urgent ones.
const noticeReady = (item, start, now) => (item.urgency === "urgent" ? start - now >= NOTICE.urgentHours * H : noticeDays(now, start) >= NOTICE.qnbnWorkingDays);

/**
 * The next window without a conflict for `item`: a night in the maintenance window (00:00-05:00) that gives the notice a
 * moved item needs from today, outside every freeze that covers it and clear of the other works (`others`, and the windows
 * already proposed in `reserved`). Planned works keep their hours (they move by whole nights); change requests are fitted
 * into the window. Null when there is none within `horizon` nights.
 */
export function proposeWindow(item, others, { freezes = [], circuits = NETWORK.circuits, now = Date.now(), reserved = [], horizon = 60 } = {}) {
  if (item.urgency === "emergency") return null;
  const span = (MAINTENANCE_WINDOW.endHour - MAINTENANCE_WINDOW.startHour) * H;
  const duration = Math.min(item.end - item.start, span);
  const m0 = morningOf(item.start);
  const offset = item.start - m0;
  const fits = (off) => off >= MAINTENANCE_WINDOW.startHour * H && off + duration <= MAINTENANCE_WINDOW.endHour * H;
  const fitted = fits(offset) ? offset : Math.min(Math.max(offset, MAINTENANCE_WINDOW.startHour * H), MAINTENANCE_WINDOW.endHour * H - duration);
  const ctx = { freezes, circuits, now };
  const pool = [...others.filter((o) => o.id !== item.id && isLive(o, now)), ...reserved.filter((r) => r.id !== item.id)];
  // A window that only needs its hours fitted may stay on its own night; any other move starts with the next one.
  const first = Math.max(m0 + (fitted !== offset ? 0 : DAY), morningOf(now));
  for (let k = 0; k <= horizon; k++) {
    const start = first + k * DAY + fitted;
    const end = start + duration;
    if (start <= now + H || !noticeReady(item, start, now)) continue;
    const candidate = finishItem({ ...item, start, end, notifiedAt: now });
    if (itemConflicts(candidate, ctx).length || pool.some((o) => pairConflicts(candidate, o, ctx).length)) continue;
    const days = Math.round((start - fitted - (item.start - offset)) / DAY);
    return { start: iso(start), end: iso(end), night: candidate.night, nightLabel: nightLabel(candidate.night), window: candidate.window, days, hoursChanged: fitted !== offset || duration !== item.end - item.start, notice: noticeDays(now, start) };
  }
  return null;
}

/** Each conflict's movers and their proposals (the most dangerous conflicts first, so their moves stay clear of each other). */
function attachProposals(conflicts, items, ctx) {
  const byKey = byId(items);
  const proposals = new Map();
  const reserved = [];
  const proposalFor = (mover) => {
    if (!proposals.has(mover.id)) {
      const p = proposeWindow(mover, items, { ...ctx, reserved });
      proposals.set(mover.id, p);
      if (p) reserved.push(finishItem({ ...mover, start: Date.parse(p.start), end: Date.parse(p.end), status: "Proposed" }));
    }
    return proposals.get(mover.id);
  };
  for (const c of conflicts) {
    const movers = moversOf(c, byKey);
    c.moves = movers.map((m) => ({ id: m.id, proposal: proposalFor(m) }));
    c.move = c.moves[0]?.id ?? null;
    c.proposal = c.moves[0]?.proposal ?? null;
    if (!c.moves.length) {
      c.advice = "Emergency repairs: the duty NOC manager sequences them on the night.";
      continue;
    }
    const kept = c.items.length > 1 ? c.items.filter((id) => !c.moves.some((m) => m.id === id)) : [];
    const parts = c.moves.map((m) => (m.proposal ? `${m.id} to ${m.proposal.window}` : `${m.id} (no night free of conflicts in the next 60: the duty NOC manager decides)`));
    c.advice = `${kept.length ? `Keep ${listText(kept)}; move` : "Move"} ${listText(parts)}: ${c.moves.length > 1 ? "for each, " : ""}the next night in the 00:00–05:00 window with no conflict and the notice a moved works needs (10 working days, 48 hours for an urgent change).`;
  }
}

// ---------- the calendar ----------
/** The live services on each cable and at each site (qnbn.services' items), for the change requests' impact. */
export function servicesIndex(services = []) {
  const bySegment = new Map();
  const bySite = new Map();
  for (const s of services) {
    for (const id of s.path ?? []) (bySegment.get(id) ?? bySegment.set(id, []).get(id)).push(s);
    for (const id of uniq([s.aEnd, s.bEnd])) (bySite.get(id) ?? bySite.set(id, []).get(id)).push(s);
  }
  return { bySegment, bySite };
}

const clientRef = (id) => (CLIENT[id] ? { id, name: CLIENT[id].name, short: CLIENT[id].short } : null);

/** What an item touches: the twin's circuits on its cables (and their role), the services and the clients. */
function enrich(item, index) {
  const segs = item.code === "olt" ? [] : item.segments;
  const circuits = circuitsOn(segs).map((c) => {
    const primary = c.path.some((s) => segs.includes(s));
    const backup = Boolean(c.protection?.some((s) => segs.includes(s)));
    const effect = item.level === "site" ? "at risk while the site works" : primary ? (c.protection?.length && !c.protection.some((s) => segs.includes(s)) ? "switches to its diverse route" : "interrupted") : "loses its protection while the works last";
    return { id: c.id, client: c.client, clientId: clientOfCircuit(c)?.id ?? null, criticality: c.criticality, type: c.type, bandwidth: c.bandwidth, role: primary && backup ? "both" : primary ? "primary" : "protection", effect };
  });
  let { servicesAffected = 0, servicesDown = 0, clientIds = [] } = item;
  if (item.source === "cab" && index) {
    const svc = item.level === "segment" ? (index.bySegment.get(item.segment) ?? []) : (index.bySite.get(item.site) ?? []).filter((s) => item.code !== "olt" || s.product === "GPON");
    servicesAffected = svc.length;
    servicesDown = item.impact === "At risk" ? 0 : item.level === "segment" ? svc.filter((s) => !(s.protection?.length && !s.protection.includes(item.segment))).length : svc.length;
    clientIds = uniq(svc.map((s) => s.client));
    // The OLT's homes are the operators' GPON wholesale.
    if (item.code === "olt" && !clientIds.length) clientIds = ["ACC-OOREDOO", "ACC-VODAFONE"];
  }
  const ids = uniq([...clientIds, ...circuits.map((c) => c.clientId)]);
  return { ...item, circuits, servicesAffected, servicesDown, clientIds: ids };
}

const RANK_ORDER = (r) => (ROW_ORDER.includes(r) ? ROW_ORDER.indexOf(r) : ROW_ORDER.length);

/** An item as the console and the AI read it: times in ISO, clients by name, its notice and its conflicts. */
function publicItem(item, conflicts, now) {
  const mine = conflicts.filter((c) => c.items.includes(item.id));
  const worst = mine.reduce((w, c) => (!w || SEVERITY_RANK[c.severity] > SEVERITY_RANK[w] ? c.severity : w), null);
  const given = item.notifiedAt ? noticeDays(item.notifiedAt, item.start) : null;
  return {
    ...item,
    start: iso(item.start),
    end: iso(item.end),
    raisedAt: iso(item.raisedAt),
    notifiedAt: iso(item.notifiedAt),
    noticePlannedAt: iso(item.noticePlannedAt),
    nightLabel: nightLabel(item.night),
    live: isLive(item, now),
    tonight: item.night === tonightOf(now),
    notice: { given, left: item.end > now ? noticeDays(now, item.start) : null, needed: item.urgency === "urgent" ? "48 hours" : item.urgency === "emergency" ? "none (emergency repair)" : `${NOTICE.qnbnWorkingDays} working days`, sent: Boolean(item.notifiedAt) },
    clients: item.clientIds.map(clientRef).filter(Boolean),
    clientCount: item.clientIds.length,
    criticalCircuits: item.circuits.filter((c) => c.criticality === "critical").length,
    conflicts: mine.map((c) => c.id),
    worst,
    move: mine.flatMap((c) => c.moves ?? []).find((m) => m.id === item.id)?.proposal ?? null,
  };
}

/**
 * The calendar: `days` nights from `first` (default tonight) with every planned works and change request in them, the
 * freezes, the conflicts (with their proposals, which look `horizon` nights ahead) and the rows (rings, then the rest).
 * Pure: give it the works and change requests (worksItem / changeRequests) and the services index.
 */
export function buildCalendar({ now = Date.now(), days = 14, first = null, works = [], changes = [], circuits = NETWORK.circuits, index = null, horizon = 60, log = [] } = {}) {
  const n = Math.max(1, Math.min(31, Math.round(Number(days) || 14)));
  const from = first ?? tonightOf(now);
  const nights = Array.from({ length: n }, (_, i) => addDays(from, i));
  const rangeStart = dohaMidnight(from) + 12 * H;
  const rangeEnd = dohaMidnight(nights.at(-1)) + 36 * H;
  const horizonEnd = dohaMidnight(from) + (n + horizon + 2) * DAY;
  const all = [...works, ...changes].filter((i) => i.end > rangeStart - DAY && i.start < horizonEnd).map((i) => enrich(i, index));
  const freezesAll = freezesBetween(rangeStart - DAY, horizonEnd + DAY);
  const ctx = { freezes: freezesAll, circuits, now };
  const allConflicts = detectConflicts(all, ctx);
  attachProposals(allConflicts, all, { ...ctx, horizon });
  const inRange = all.filter((i) => i.end > rangeStart && i.start < rangeEnd).sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  const ids = new Set(inRange.map((i) => i.id));
  const conflicts = allConflicts.filter((c) => c.items.some((id) => ids.has(id)));
  const items = inRange.map((i) => publicItem(i, conflicts, now));
  const freezes = freezesAll
    .filter((f) => f.end > rangeStart && f.start < rangeEnd)
    .map((f) => ({ ...f, start: iso(f.start), end: iso(f.end), window: windowLabel(f.start, f.end), nights: nights.filter((d) => f.start < dohaMidnight(d) + 36 * H && f.end > dohaMidnight(d) + 12 * H), rows: f.scope === "national" ? null : uniq([...f.segments.map((segment) => rowOf({ segment })), ...f.sites.map((site) => rowOf({ site }))]), clientList: f.clients.map(clientRef).filter(Boolean), active: f.start <= now && f.end > now }));
  const worstOf = (list) => list.reduce((w, c) => (!w || SEVERITY_RANK[c.severity] > SEVERITY_RANK[w] ? c.severity : w), null);
  const nightsOut = nights.map((date, i) => {
    const mine = items.filter((x) => x.night === date);
    const cs = conflicts.filter((c) => c.night === date || c.items.some((id) => mine.some((x) => x.id === id)));
    const morning = local(dohaMidnight(date) + 36 * H).getUTCDay();
    return { date, label: nightLabel(date), tonight: i === 0 && from === tonightOf(now), weekend: [5, 6].includes(morning), items: mine.map((x) => x.id), conflicts: cs.length, worst: worstOf(cs), freezes: freezes.filter((f) => f.nights.includes(date)).map((f) => f.id) };
  });
  // The three main rings always have a row (an empty one says nothing is planned on them); then the rows with works.
  const rows = uniq([...RING_ORDER.slice(0, 3), ...items.map((x) => x.row)]).sort((a, b) => RANK_ORDER(a) - RANK_ORDER(b) || a.localeCompare(b)).map((row) => ({ id: row, label: row, ring: RINGS.has(row), items: items.filter((x) => x.row === row).length }));
  const count = (sev) => conflicts.filter((c) => c.severity === sev).length;
  const tonight = nightsOut[0]?.tonight ? nightsOut[0] : null;
  return {
    at: iso(now),
    from,
    to: nights.at(-1),
    days: n,
    window: MAINTENANCE_WINDOW,
    notice: NOTICE,
    rules: RULES,
    nights: nightsOut,
    rows,
    items,
    freezes,
    conflicts,
    summary: {
      items: items.length,
      works: items.filter((x) => x.source === "qnbn").length,
      changes: items.filter((x) => x.source === "cab").length,
      conflicts: conflicts.length,
      bySeverity: { critical: count("critical"), high: count("high"), medium: count("medium"), low: count("low") },
      byRule: Object.fromEntries(Object.keys(RULES).map((r) => [r, conflicts.filter((c) => c.rule === r).length])),
      freezes: freezes.length,
      activeFreezes: freezes.filter((f) => f.active).map((f) => f.id),
      tonight: tonight ? { night: tonight.date, label: tonight.label, items: tonight.items.length, conflicts: tonight.conflicts, worst: tonight.worst, freezes: tonight.freezes } : null,
    },
    log,
  };
}

// ---------- the planned-works notice (Rania, client communications) ----------
/** A client's representative as the notice reaches them: the console's contact (Admin may route it), else the pack's. */
function representative(client, contacts) {
  const key = client.contact;
  const live = key ? contacts?.(key) : null;
  if (live?.name) return { key: live.key ?? key, name: live.name, role: live.role ?? null, email: live.email ?? null, realEmail: live.realEmail ?? null, organisation: client.name };
  const pack = key ? PACK[key] : null;
  return { key: key ?? `client:${client.id}`, name: pack?.name ?? `${client.short} operations`, role: pack?.role ?? "Operations contact", email: pack?.email ?? pack?.reach?.email ?? null, realEmail: pack?.reach?.deliverTo ?? null, organisation: client.name };
}

// What the notice says (Admin › Messages); the works' facts are listed after the opening as they are.
const NOTICE_VARS = {
  firstName: ["The client contact's first name (“colleague” when the contact has no name)", "Khalid"],
  name: ["The client contact's name", "Khalid Al-Sada"],
  client: ["The client", "Vodafone Qatar"],
  id: ["The works' reference", "PW-2310"],
  type: ["What the works are", "Splice closure replacement"],
  title: ["The works' title", "Splice closure SC-AS-07"],
  place: ["Where, with its word: “on MS-RY-01” (a cable) or “at Lusail CO” (a site)", "on MS-RY-01"],
  where: ["The route or the site", "Msheireb → Al Rayyan"],
  window: ["When (Doha time)", "Thu 26 Nov 01:00–04:00"],
  detail: ["What the works do", "Replacement of splice closure SC-AS-07."],
  circuits: ["How many of the client's circuits the works touch", "2"],
};
export const noticeMessages = defineMessages({
  id: "messages.changes",
  title: "Planned-works notices to clients",
  description: "The email client communications send each affected client about planned works on the network. The works' facts (window, reference, the client's circuits, the expected interruption and the rollback) are listed after the opening.",
  editions: ["telecom"],
  fields: templates(NOTICE_VARS, [
    { key: "subject", label: "Subject", required: true, max: 300, default: "Planned works notice {{id}}: {{type}} {{place}}, {{window}}" },
    { key: "heading", label: "Heading", required: true, max: 200, default: "Planned works notice" },
    { key: "subheading", label: "Under the heading", max: 200, default: "{{window}} · {{where}}" },
    { key: "greeting", label: "Greeting", max: 200, default: "Dear {{firstName}}," },
    { key: "intro", label: "Opening", help: "When some of the client's circuits are on the works' route or site", required: true, max: 1500, default: "QNBN will carry out planned works on its network that touch your circuits. {{detail}}" },
    { key: "introServices", label: "Opening, no circuit listed", help: "When none of the client's circuits is listed: its services may still use the route", required: true, max: 1500, default: "QNBN will carry out planned works on its network that may touch your services. {{detail}}" },
    { key: "objectionTitle", label: "Objections: title", max: 200, default: "If this window clashes with critical activity" },
    { key: "objection", label: "Objections", default: "Tell us within 3 working days with the reason: QNBN will propose another window. Scheduled maintenance is outside the service credits." },
    { key: "signOff", label: "Sign-off", default: "Rania, Major Incident Communications · QNBN Service Desk (24/7) · 800 7626" },
  ]),
});

/** The email that tells one client about a works item: what, when, which of its circuits and what to expect. */
export function noticeEmail(item, client, to) {
  const t = noticeMessages.get();
  const mine = item.circuits.filter((c) => c.clientId === client.id);
  const down = mine.filter((c) => c.effect === "interrupted");
  const vars = { firstName: String(to.name ?? "colleague").split(" ")[0], name: to.name ?? "", client: client.name, id: item.id, type: item.type, title: item.title, place: item.segment ? `on ${item.segment}` : `at ${SITE[item.site]?.name ?? item.site}`, where: item.where, window: item.window, detail: item.detail, circuits: mine.length };
  const objection = { title: line(t.objectionTitle, vars), text: fill(t.objection, vars) };
  return {
    to,
    subject: line(t.subject, vars),
    heading: line(t.heading, vars),
    subheading: line(t.subheading, vars),
    blocks: [
      ...paragraphs(t.greeting, vars),
      ...paragraphs(mine.length ? t.intro : t.introServices, vars),
      {
        type: "facts",
        rows: [
          ["Works", item.title],
          ["Window", `${item.window} (Doha time)`],
          ["Reference", item.id],
          ["Your circuits", mine.length ? mine.map((c) => `${c.id} (${c.effect})`).join("; ") : "Services that use this route or site"],
          ["Expected interruption", down.length ? "Up to 15 minutes for each unprotected circuit" : "None expected: protected circuits switch to their diverse route"],
          ["Rollback", item.rollback],
        ],
      },
      ...(objection.title || objection.text ? [{ type: "callout", tone: "info", ...objection }] : []),
      ...paragraphs(t.signOff, vars),
    ],
  };
}

// ---------- the live calendar ----------
const blank = () => ({ version: 1, changes: {}, works: {}, notices: {}, missions: {}, log: [] });
const HORIZON = 60;
// The AI workforce's conflict missions (server/noc/noc-playbooks.js): the step that moves the works on the calendar.
export const RESOLVE_PLAYBOOK = "noc.resolve-conflict";
export const MOVE_STEP = "smove";

class ChangeCalendar extends EventEmitter {
  #state = blank();
  #write = null;
  #timer = null;
  #signature = null;
  #version = 0;
  #cache = new Map();
  #index = { at: 0, value: null };
  #watching = false;
  #following = new Set();
  #again = new Set();

  async load() {
    const data = await readJson(nocFile("changes"));
    if (data?.version === 1) this.#state = { ...blank(), ...data, missions: data.missions ?? {}, log: data.log ?? [] };
  }

  /** Watches for new change requests and moved planned works, so the consoles refresh (timers unref'd). */
  start() {
    if (!this.#watching) {
      this.#watching = true;
      qnbn.on?.("work", () => this.#changed(false));
      // The AI workforce's conflict missions: the works move here when a mission reaches its move step.
      import("../workflows.js")
        .then(({ workflows }) => workflows.on?.("workflow", (w) => this.followMission(w).catch((error) => console.error("[noc changes] a conflict mission could not be followed:", error.message))))
        .catch(() => {});
    }
    if (this.#timer) return;
    this.#signature = this.#signatureNow();
    this.#timer = setInterval(() => {
      const sig = this.#signatureNow();
      if (sig !== this.#signature) {
        this.#signature = sig;
        this.#changed(false);
      }
    }, 5 * 60_000);
    this.#timer.unref?.();
  }

  /** The demo reset: no moves, notices or log of the console's own. */
  async reset() {
    this.#state = blank();
    await this.#save();
    this.#changed(false);
  }

  #signatureNow() {
    try {
      const now = Date.now();
      return changeRequests({ first: tonightOf(now), nights: 14, now, overrides: this.#state.changes }).map((c) => `${c.id}:${c.status}:${c.notifiedAt ? 1 : 0}`).join("|");
    } catch {
      return null;
    }
  }

  #changed(save = true) {
    this.#version++;
    this.#cache.clear();
    if (save) this.#save().catch(() => {});
    this.emit("change");
  }

  #save() {
    this.#write ??= writeQueue(nocFile("changes"), "noc-changes");
    return this.#write(JSON.stringify(this.#state, null, 1));
  }

  #log(entry) {
    this.#state.log = [{ at: new Date().toISOString(), ...entry }, ...this.#state.log].slice(0, 100);
  }

  /** The live services on each cable and site (rebuilt every two minutes). */
  #services(records) {
    if (records !== qnbn) return servicesIndex(records.services?.({ status: "active", limit: 1_000_000 })?.items ?? []);
    if (this.#index.value && Date.now() - this.#index.at < 120_000) return this.#index.value;
    this.#index = { at: Date.now(), value: servicesIndex(qnbn.services({ status: "active", limit: 1_000_000 }).items) };
    return this.#index.value;
  }

  #sources(records, now, first, nights) {
    const works = (records.works?.({ limit: 400 })?.items ?? []).map((w) => worksItem(w, this.#state.works));
    return { works, changes: changeRequests({ first, nights, now, overrides: this.#state.changes }) };
  }

  /** The calendar for `days` nights from `from` (default tonight): what the console's Change calendar and the AI read. */
  view({ days = 14, from = null, now = Date.now(), records = qnbn } = {}) {
    const n = Math.max(1, Math.min(31, Math.round(Number(days) || 14)));
    const first = /^\d{4}-\d{2}-\d{2}$/.test(String(from ?? "")) ? from : tonightOf(now);
    const key = `${first}|${n}|${Math.floor(now / 30_000)}|${this.#version}`;
    if (records === qnbn && this.#cache.has(key)) return this.#cache.get(key);
    const { works, changes } = this.#sources(records, now, first, n + HORIZON);
    const out = buildCalendar({ now, days: n, first, works, changes, index: this.#services(records), horizon: HORIZON, log: this.#state.log.slice(0, 20) });
    if (records === qnbn) {
      if (this.#cache.size > 12) this.#cache.clear();
      this.#cache.set(key, out);
    }
    return out;
  }

  /** One item with its conflicts (in full), the freezes on its window and the notices sent for it (the next 93 nights). */
  detail(id, options = {}) {
    const key = String(id ?? "");
    const tonight = tonightOf(options.now ?? Date.now());
    for (let k = 0; k < 3; k++) {
      const cal = this.view({ ...options, days: 31, from: k ? addDays(tonight, 31 * k) : null });
      const item = cal.items.find((x) => x.id === key);
      if (item) return { item, conflicts: cal.conflicts.filter((c) => c.items.includes(item.id)), related: cal.items.filter((x) => x.id !== item.id && cal.conflicts.some((c) => c.items.includes(item.id) && c.items.includes(x.id))), freezes: cal.freezes.filter((f) => f.start < item.end && f.end > item.start), notices: this.#state.notices[item.id] ?? null, rules: RULES, notice: NOTICE, window: MAINTENANCE_WINDOW };
    }
    throw fail(404, `${clip(id, 30)} is not on the change calendar for the next 93 nights`);
  }

  /** Tonight's works, conflicts and the freezes in force (the video wall and the shift handover). */
  tonight({ now = Date.now(), records = qnbn } = {}) {
    const cal = this.view({ days: 2, now, records });
    const night = cal.nights[0];
    const items = cal.items.filter((x) => x.night === night.date);
    return { night: night.date, label: night.label, items, conflicts: cal.conflicts.filter((c) => c.items.some((id) => items.some((x) => x.id === id))), freezes: cal.freezes.filter((f) => f.nights.includes(night.date) || f.active), summary: cal.summary };
  }

  /** The works and changes whose window overlaps [from, to] (epoch ms), with their conflicts: the next shift's. */
  between(from, to, { now = Date.now(), records = qnbn } = {}) {
    const cal = this.view({ days: Math.max(2, Math.ceil((to - now) / DAY) + 1), now, records });
    const items = cal.items.filter((x) => Date.parse(x.start) < to && Date.parse(x.end) > from);
    return { items, conflicts: cal.conflicts.filter((c) => c.items.some((id) => items.some((x) => x.id === id))), freezes: cal.freezes.filter((f) => Date.parse(f.start) < to && Date.parse(f.end) > from) };
  }

  /**
   * Moves a works item: to `start`/`end` (ISO), to the same hours on `night` (YYYY-MM-DD, its evening) or `days` later,
   * else to its proposed window. Planned works move with qnbn.rescheduleWork (whole nights, the clients re-notified);
   * a change request's new window is kept here (its clients are told again before it).
   */
  async reschedule(id, { start = null, end = null, night = null, days = null, reason = null, by = null } = {}, { records = qnbn, now = Date.now() } = {}) {
    const { item, conflicts } = this.detail(id, { now, records });
    const was = { start: Date.parse(item.start), end: Date.parse(item.end) };
    if (was.start <= now) throw fail(409, `${item.id} has already started or finished: it cannot be moved.`);
    if (item.urgency === "emergency") throw fail(409, `${item.id} is an emergency repair: the duty NOC manager sequences it on the night.`);
    let target = null;
    if (start && end && Number.isFinite(Date.parse(start)) && Number.isFinite(Date.parse(end))) target = { start: Date.parse(start), end: Date.parse(end) };
    else if (night && /^\d{4}-\d{2}-\d{2}$/.test(String(night))) {
      const shift = Math.round((dohaMidnight(night) - dohaMidnight(item.night)) / DAY) * DAY;
      target = { start: was.start + shift, end: was.end + shift };
    } else if (Number(days) > 0) target = { start: was.start + Math.round(Number(days)) * DAY, end: was.end + Math.round(Number(days)) * DAY };
    else {
      const p = item.move ?? conflicts.flatMap((c) => c.moves ?? []).find((m) => m.id === item.id)?.proposal ?? null;
      if (!p) throw fail(409, conflicts.length ? `No conflict-free night was found for ${item.id}: choose a night.` : `${item.id} has no conflict to move it for: choose a night.`);
      target = { start: Date.parse(p.start), end: Date.parse(p.end) };
    }
    if (!(target.end > target.start) || target.start <= now) throw fail(400, "The new window must be in the future and end after it starts.");
    const why = clip(reason, 300) || `Moved from ${windowLabel(was.start, was.end)} by the NOC's change calendar`;
    if (item.source === "qnbn") {
      const shiftDays = Math.round((morningOf(target.start) - morningOf(was.start)) / DAY);
      const hoursMoved = target.start - morningOf(target.start) !== was.start - morningOf(was.start) || target.end - target.start !== was.end - was.start;
      if (shiftDays < 1 && !hoursMoved) throw fail(400, "Planned works move to a later night.");
      if (shiftDays >= 1) await records.rescheduleWork(item.id, { days: shiftDays, reason: why, by });
      const o = this.#state.works[item.id] ?? {};
      this.#state.works[item.id] = { ...o, trim: hoursMoved ? { startOffset: target.start - morningOf(target.start), endOffset: target.end - morningOf(target.start) } : null, noticeSentAt: null };
    } else {
      this.#state.changes[item.id] = { start: target.start, end: target.end, by, at: now, reason: why, was, notifiedAt: null };
    }
    this.#log({ action: "reschedule", id: item.id, by, text: `${item.id} moved from ${windowLabel(was.start, was.end)} to ${windowLabel(target.start, target.end)}${by ? ` by ${by}` : ""}` });
    await this.#save();
    this.#changed(false);
    const after = this.detail(item.id, { now, records });
    return { ok: true, id: item.id, from: windowLabel(was.start, was.end), to: after.item.window, item: after.item, conflicts: after.conflicts, message: `${item.id} moved to ${after.item.window}${after.conflicts.length ? `: ${plural(after.conflicts.length, "conflict")} left` : ": no conflict left"}. The clients ${item.source === "qnbn" ? "were notified again" : "are told again before the window"}.` };
  }

  /**
   * "Send the notices": Rania emails every affected client (12 at most, the critical ones first) about a works item. Each
   * email goes out with the console's mailer (a copy without a mailbox keeps a preview in its outbox); `send` replaces it.
   */
  async notify(id, { by = null } = {}, { records = qnbn, now = Date.now(), send = null, contacts = null } = {}) {
    const { item } = this.detail(id, { now, records });
    if (Date.parse(item.end) <= now) throw fail(409, `${item.id} is over: there is nothing to notify.`);
    const clients = item.clientIds.map((cid) => CLIENT[cid]).filter(Boolean);
    if (!clients.length) throw fail(409, `${item.id} touches no client's service: no notice is needed.`);
    const rank = (c) => -(item.circuits.filter((x) => x.clientId === c.id && x.criticality === "critical").length * 10 + item.circuits.filter((x) => x.clientId === c.id).length);
    const chosen = [...clients].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name)).slice(0, 12);
    const deliver = send ?? (await mailSender());
    const lookup = contacts ?? (await contactLookup());
    const results = [];
    for (const c of chosen) {
      const to = representative(c, lookup);
      const email = noticeEmail({ ...item, start: Date.parse(item.start), end: Date.parse(item.end) }, c, to);
      try {
        const r = await deliver(email);
        results.push({ client: c.id, name: c.name, to: to.name, status: r?.status ?? "sent", detail: r?.reason ?? (r?.deliveredTo ? `To ${r.deliveredTo}` : null), ref: r?.id ?? null });
      } catch (error) {
        results.push({ client: c.id, name: c.name, to: to.name, status: "failed", detail: clip(error.message, 160), ref: null });
      }
    }
    const sent = results.filter((r) => ["sent", "queued", "preview"].includes(r.status)).length;
    const at = now;
    this.#state.notices[item.id] = { at: iso(at), by, sent, total: clients.length, results };
    if (item.source === "cab") this.#state.changes[item.id] = { ...(this.#state.changes[item.id] ?? {}), notifiedAt: at };
    else this.#state.works[item.id] = { ...(this.#state.works[item.id] ?? {}), noticeSentAt: item.notifiedAt ? (this.#state.works[item.id]?.noticeSentAt ?? null) : at };
    this.#log({ action: "notify", id: item.id, by, text: `Rania sent the planned-works notice for ${item.id} to ${plural(sent, "client")}${clients.length > chosen.length ? ` (the ${chosen.length} most affected of ${clients.length}; the rest see it on the TT Web portal)` : ""}` });
    await this.#save();
    this.#changed(false);
    const previews = results.filter((r) => r.status === "preview").length;
    return { ok: sent > 0, id: item.id, sent, total: clients.length, results, message: `Rania sent the notice for ${item.id} to ${plural(sent, "client")}${previews ? ` (${previews} kept as previews: no sending mailbox is set up in Admin › Communications)` : ""}.` };
  }

  /**
   * Follows an AI workforce mission that resolves a conflict (noc.resolve-conflict): when it reaches its move step, the
   * works move with this calendar's own reschedule (to the window the calendar proposes, as the change owners agreed and
   * the duty NOC manager approved); when it completes, Rania's notices to the clients of the moved works are recorded.
   * Each happens once per mission. `workflows.get` (latest) is read again when an update arrived meanwhile.
   */
  async followMission(w, { now = Date.now(), records = qnbn, latest = null } = {}) {
    const ctx = w?.data?.context;
    if (ctx?.playbook !== RESOLVE_PLAYBOOK || ctx.kind !== "change-conflict" || !w.id) return null;
    if (this.#following.has(w.id)) {
      this.#again.add(w.id);
      return null;
    }
    this.#following.add(w.id);
    try {
      return await this.#follow(w, { now, records });
    } finally {
      this.#following.delete(w.id);
      if (this.#again.delete(w.id)) {
        const next = latest ?? (await import("../workflows.js").catch(() => null))?.workflows?.get?.(w.id);
        if (next) await this.followMission(next, { now: Date.now(), records });
      }
    }
  }

  async #follow(w, { now, records }) {
    const ctx = w.data.context;
    const missions = (this.#state.missions ??= {});
    const mine = missions[w.id] ?? { conflict: ctx.id, moved: null, noticed: null };
    let changed = false;
    if (!mine.moved && (w.data?.visits ?? []).some((v) => v.stepId === MOVE_STEP)) {
      const cal = this.view({ days: 31, now, records });
      const conflict = cal.conflicts.find((c) => c.id === ctx.id) ?? null;
      const moves = (conflict?.moves ?? []).filter((m) => m.proposal);
      mine.moved = [];
      for (const m of moves) {
        try {
          const r = await this.reschedule(m.id, { reason: `Agreed with the change owners and approved by the duty NOC manager (AI workforce mission ${w.id})`, by: "Yousef, AI workforce" }, { records, now });
          mine.moved.push({ id: m.id, ok: true, from: r.from, to: r.to, message: r.message });
        } catch (error) {
          mine.moved.push({ id: m.id, ok: false, message: clip(error.message, 200) });
        }
      }
      if (!conflict) this.#log({ action: "reschedule", id: ctx.id, by: "Yousef, AI workforce", text: `Mission ${w.id}: the conflict was already resolved on the calendar; nothing left to move` });
      mine.at = new Date(now).toISOString();
      changed = true;
    }
    if (mine.moved?.length && !mine.noticed && w.status === "completed") {
      const told = (w.steps ?? []).filter((s) => /^sn\d+/.test(s.key));
      const results = told.map((s) => ({ name: s.title, status: s.status === "done" ? "sent" : s.status }));
      const sent = results.filter((r) => r.status === "sent").length;
      for (const m of mine.moved.filter((x) => x.ok)) this.recordNotice(m.id, { by: "Rania, AI workforce", missionId: w.id, sent, total: told.length, results, now });
      mine.noticed = { at: new Date(now).toISOString(), sent };
      changed = true;
    }
    if (!changed) return mine;
    missions[w.id] = mine;
    await this.#save();
    this.#changed(false);
    return mine;
  }

  /** Records the planned-works notices an AI workforce mission sent for a works item (the clients were emailed in it). */
  recordNotice(id, { by = null, missionId = null, sent = 0, total = 0, results = [], now = Date.now() } = {}) {
    const key = String(id ?? "");
    const at = now;
    this.#state.notices[key] = { at: iso(at), by, sent, total, results, missionId };
    if (/^CR-/.test(key)) this.#state.changes[key] = { ...(this.#state.changes[key] ?? {}), notifiedAt: at };
    else this.#state.works[key] = { ...(this.#state.works[key] ?? {}), noticeSentAt: at };
    this.#log({ action: "notify", id: key, by, text: `Rania told ${plural(sent, "client")} of the new window for ${key} in mission ${missionId ?? "of the AI workforce"}` });
  }

  /** The AI workforce's conflict missions this calendar followed (what moved and when). */
  missionOf(missionId) {
    return this.#state.missions?.[missionId] ?? null;
  }
}

// The mailer and the console's contacts, read when a notice goes out (a copy without them still answers).
async function mailSender() {
  const mod = await import("../mailer.js").catch(() => null);
  const personas = await import("../personas.js").catch(() => null);
  const agentKey = personas?.AGENTS?.x_rania ? "x_rania" : "concierge";
  if (!mod?.mailer) return async () => ({ status: "preview", reason: "Email is not available" });
  return (email) => mod.mailer.send({ agentKey, kind: "works-notice", ...email });
}
async function contactLookup() {
  const personas = await import("../personas.js").catch(() => null);
  const industry = await import("../industry.js").catch(() => null);
  return (key) => personas?.CONTACTS?.[industry?.industry?.contactKey?.(key) ?? key] ?? null;
}

export const changeCalendar = new ChangeCalendar();
