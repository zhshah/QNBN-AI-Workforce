// The major-incident war room of QNBN's NOC (Telecommunications edition): one room per major incident open on the live
// network twin (a fibre cut above all; also a central office on batteries, a degrading fibre, an excavator next to a
// trunk, water in a splice closure) and per open major incident in QNBN's records. Each room follows QNBN's fibre-cut
// runbook stage by stage (owner, target and timer), the impact by restoration priority with each circuit's backup state,
// the service credits at stake under the SLA annex (now and at the restoration ETA, as Admin › Processes sets the annex),
// the client updates every 30 minutes and the CRA notice (worded in Admin › Messages). "Let the agents run it" runs the
// restoration on an accelerated clock (the times shown are the real times they stand for) and restores the twin at the
// end. The reason-for-outage report and the damage claim: ./rfo.js.
import { EventEmitter } from "node:events";
import { NETWORK, NETWORK_RUNBOOKS, networkAlong, networkTwin } from "../network-twin.js";
import { qnbn } from "../qnbn.js";
import { addWorkingDays, addWorkingHours, CLIENT_REACH, CLIENTS, creditBands, dohaDay, frtHours, H, hash, percentText, regionOf, seeded, serviceCredit, SLA, SLA_PROFILES, STAFF_REACH } from "../qnbn-data.js";
import { CONTRACTORS } from "../qnbn-commercial.js";
import { TELECOM } from "../industry-telecom.js";
import { defineMessages, line, paragraphs, templates } from "../message-wording.js";
import { fill } from "../settings.js";
import { readJson, writeQueue } from "../store.js";
import { frame } from "../visuals-network.js";
import { kpiTiles, mapOf, timelineOf } from "../visuals.js";
import { nocFile } from "./files.js";
import { claimHtml, claimModel, compactTrace, RATES, rfoFromRecords, rfoHtml, rfoModel, rulesSummary } from "./rfo.js";

const MIN = 60_000;
const TICK_MS = 1_500;
const MAX_ROOMS = 30;
// "Let the agents run it": the whole restoration in about five real minutes, whatever it represents.
const DEMO_RUN_MS = 5 * MIN;
const UPDATE_EVERY_MIN = 30;
const FIRST_NOTICE_MIN = 15;
const TZ = "Asia/Qatar";
const FINAL = new Set(["completed", "rejected", "cancelled"]);
const KIND_RANK = { cut: 0, power: 1, degrade: 2, dig: 3, water: 4 };
export const SEVERITY = { cut: "P1", power: "P1", degrade: "P2", dig: "P2", water: "P3" };
export const KIND_LABEL = { cut: "Fibre cut", power: "Central office on batteries", degrade: "Fibre degrading", dig: "Excavation near a trunk", water: "Water in a splice closure" };

// ---------- small helpers ----------
const byId = (list) => Object.assign(Object.create(null), Object.fromEntries(list.map((x) => [x.id, x])));
const SITE = byId(NETWORK.sites);
const SEGMENT = byId(NETWORK.segments);
const CIRCUIT = byId(NETWORK.circuits);
const CLOSURE = byId(NETWORK.closures);
const CLIENT = byId(CLIENTS);
const CLIENT_BY_CONTACT = new Map(CLIENTS.filter((c) => c.contact).map((c) => [c.contact, c]));
export const toMs = (v) => (v == null || v === "" ? null : typeof v === "number" ? v : Date.parse(v));
export const iso = (ms) => (typeof ms === "number" && Number.isFinite(ms) ? new Date(ms).toISOString() : null);
export const round = (v, d = 0) => Math.round(v * 10 ** d) / 10 ** d;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const clip = (text, max) => {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
export const qar = (n) => `QAR ${Math.round(n ?? 0).toLocaleString("en-US")}`;
export const plural = (n, word, many = `${word}s`) => `${Number(n).toLocaleString("en-US")} ${n === 1 ? word : many}`;
const fail = (status, message) => Object.assign(new Error(message), { status });
const firstName = (name) => String(name ?? "").replace(/^(dr|eng)\.?\s+/i, "").split(/\s+/)[0] || "Hello";
/** A time in Doha, as the console shows it: "15:24". */
export const clockOf = (v) => (v == null ? "–" : new Date(toMs(v)).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: TZ }));
/** A date and time in Doha: "Mon 23 Nov 2026, 15:24". */
export const whenOf = (v) => (v == null ? "–" : new Date(toMs(v)).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: TZ }));
export const dayOf = (v) => (v == null ? "–" : new Date(toMs(v)).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: TZ }));
/** A duration in minutes, in words: "4 h 23 min". */
export function lasted(minutes) {
  const m = Math.max(0, Math.round(minutes ?? 0));
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
}
const toRad = (d) => (d * Math.PI) / 180;
function kmBetween([lat1, lon1], [lat2, lon2]) {
  const a = Math.sin(toRad(lat2 - lat1) / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(toRad(lon2 - lon1) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a));
}
const doHour = (ms) => Number(new Date(ms + 3 * H).toISOString().slice(11, 13));
const isNight = (ms) => doHour(ms) < 6 || doHour(ms) >= 18;

// ---------- circuits: the client, the SLA profile, the restoration priority and the fibres they use ----------
const clientOfCircuit = (c) => CLIENT_BY_CONTACT.get(c.contact) ?? CLIENTS.find((x) => x.name === c.client || x.short === c.client) ?? null;
const productOf = (c) => (/dark fibre/i.test(c.type) ? "CO-CO" : /backhaul|small cells|small-cell/i.test(c.type) ? "MBH" : /ITS ring/i.test(c.type) ? "C2C-2" : "P2P-2");
const shortOf = (c) => clientOfCircuit(c)?.short ?? String(c.client).replace(/\s*\(.*\)$/, "");

/** The SLA profile a twin circuit is sold under (as QNBN's records hold it: server/qnbn-data.js). */
export function slaProfileOf(circuit) {
  if (circuit.criticality === "critical") return "Critical";
  const product = productOf(circuit);
  if (product === "MBH" || product === "GPON") return "Enhanced";
  const client = clientOfCircuit(circuit);
  if (!client) return "Standard";
  return client.sla === "Critical" ? "Enhanced" : client.sla;
}

export const PRIORITY_GROUPS = [
  { key: "life-safety", label: "Life-safety & critical government", detail: "UGN, MoI, ISF, HMC, MoPH and public safety: spliced first" },
  { key: "backhaul", label: "Operators' mobile backhaul", detail: "Ooredoo and Vodafone Qatar tower and small-cell links" },
  { key: "enterprise", label: "Enterprise & other clients", detail: "Energy, finance, media, venues and cloud: critical first" },
];
const LIFE_SAFETY = new Set(["Government & security", "Health"]);
/** Where a circuit stands in QNBN's restoration order: life-safety and critical government, then mobile backhaul, then enterprise. */
export function priorityGroupOf(circuit) {
  const client = clientOfCircuit(circuit);
  if (circuit.criticality === "critical" && (circuit.id.startsWith("UGN-") || LIFE_SAFETY.has(client?.sector))) return "life-safety";
  if (client?.sector === "Telecom operators" || productOf(circuit) === "MBH") return "backhaul";
  return "enterprise";
}
/** The fibres a circuit takes in its cable: a pair per link or per 10G wavelength, or the fibres it rents. */
export function fibresOf(circuit) {
  const text = `${circuit.type} ${circuit.bandwidth}`;
  const fibres = /(\d+)\s*fibres?\b/i.exec(text);
  if (fibres) return Number(fibres[1]);
  if (/fibre pair/i.test(text)) return 2;
  const pairs = /(\d+)\s*pairs?\b/i.exec(text);
  if (pairs) return 2 * Number(pairs[1]) + 2;
  const waves = /^(\d+)\s*x\s*\d+G/i.exec(String(circuit.bandwidth));
  return waves ? 2 * Number(waves[1]) : 2;
}
/** The fibres lit on a cable (as the twin counts them). */
export const litOf = (segment) => Math.round(segment.fibres * (0.4 + (hash(segment.id) % 30) / 100));
const CRITICALITY = { critical: 2, high: 1, standard: 0 };

// ---------- service credits under the SLA annex ----------
// How the war room names each SLA profile when it states the rule (the hours and the clock come from the annex).
const PROFILE_PHRASE = { Standard: "standard licence SLA", Enhanced: "Enhanced sub-frame", Critical: "Critical: UGN, health and security" };
const orList = (items) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} or ${items.at(-1)}`);
/** The annex's credits and repair targets in a sentence, as Admin › Processes sets them. */
export function creditRule() {
  const targets = Object.entries(PROFILE_PHRASE).map(([id, phrase]) => `${SLA_PROFILES[id].frtHours} ${SLA_PROFILES[id].working ? "working hours" : "hours"} (${phrase})`);
  const calendar = Object.keys(PROFILE_PHRASE).filter((id) => !SLA_PROFILES[id].working);
  const clock = !calendar.length ? "" : calendar.length > 1 ? ", in calendar hours for the sub-frame agreements" : `, in calendar hours for the ${calendar[0]} sub-frame agreement`;
  return `SLA annex: ${orList(SLA.credits.map(([, share]) => percentText(share)))} of a connection's monthly charge when its repair is up to ${creditBands().hours} hours late. Repair targets: ${orList(targets)}${clock}.`;
}
/** A down circuit's service credit if restored at `restoredMs` (the annex's rule, in the profile's working or calendar hours). */
export function circuitCredit(circuit, openedMs, restoredMs) {
  const profile = slaProfileOf(circuit);
  const p = SLA_PROFILES[profile];
  const hours = Math.max(0, frtHours(openedMs, Math.max(openedMs, restoredMs), profile));
  const hoursOver = Math.max(0, hours - p.frtHours);
  const credit = serviceCredit(circuit.monthlyQar, hoursOver);
  return { profile, targetH: p.frtHours, working: p.working, hours: round(hours, 2), hoursOver: round(hoursOver, 2), share: credit.share, amount: credit.amount };
}
/** When each credit band of the annex starts for a circuit down since `openedMs` (as published: 5% after its repair target, 10% two hours later, then 15% and 20%). */
export function creditSteps(circuit, openedMs) {
  const profile = slaProfileOf(circuit);
  const p = SLA_PROFILES[profile];
  const after = (h) => (p.working ? addWorkingHours(openedMs, p.frtHours + h) : openedMs + (p.frtHours + h) * H);
  return SLA.credits.map(([limit, share], i) => ({ at: after(i === 0 ? 0 : SLA.credits[i - 1][0]), share, amount: Math.round(circuit.monthlyQar * share), upToHours: Number.isFinite(limit) ? limit : null }));
}

// ---------- the network around a fault ----------
const CORE = ["CO-WB", "CO-MS"];
function reachable(down) {
  const seen = new Set(CORE);
  const queue = [...CORE];
  while (queue.length) {
    const here = queue.shift();
    for (const s of NETWORK.segments) {
      if (down.has(s.id) || (s.from !== here && s.to !== here)) continue;
      const next = s.from === here ? s.to : s.from;
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return seen;
}
/** The sites cut off from the core because of this cable (alone or with the other cuts now). */
function isolatedBy(segmentId, snapshot) {
  const down = new Set((snapshot.segments ?? []).filter((s) => s.status === "cut").map((s) => s.id));
  if (!down.has(segmentId)) return new Set();
  const now = reachable(down);
  const without = reachable(new Set([...down].filter((id) => id !== segmentId)));
  return new Set(NETWORK.sites.filter((s) => !now.has(s.id) && without.has(s.id)).map((s) => s.id));
}
const segmentOfIncident = (incident) => (incident.kind === "power" ? null : incident.kind === "water" ? (CLOSURE[incident.target]?.segment ?? (SEGMENT[incident.target] ? incident.target : null)) : SEGMENT[incident.target] ? incident.target : (incident.segment ?? null));
const STATE_ORDER = { down: 0, "at-risk": 1, rerouted: 2, spliced: 3, protected: 4, restored: 5, reverted: 6, up: 7 };
const via = (path) => (path?.length ? path.join(" → ") : null);
export const STATE_TEXT = { down: "Down", rerouted: "On its diverse route", spliced: "Primary spliced", restored: "Back in service", reverted: "Back on its primary route", "at-risk": "At risk", protected: "Protected", up: "Up" };

/**
 * What one fault takes out, by restoration priority: every circuit on the cable (or through the central office) with its
 * backup state, the clients, the 5G sites off air and the homes cut off. `snapshot` is the twin's view() (or a fixture
 * with its shape); `room` adds what the war room remembers once the twin is restored (which circuits were down).
 */
export function incidentImpact(incident, snapshot = {}, room = null) {
  const kind = incident.kind;
  const segmentId = segmentOfIncident(incident);
  const live = new Map((snapshot.circuits ?? []).map((c) => [c.id, c]));
  const downIds = new Set(room?.downIds ?? incident.impact?.down ?? []);
  const reroutedIds = new Set(room?.reroutedIds ?? incident.impact?.rerouted ?? []);
  const resolved = incident.status === "resolved" || Boolean(room && room.status !== "active");
  const riding = kind === "power" ? NETWORK.circuits.filter((c) => c.path.some((s) => SEGMENT[s]?.from === incident.target || SEGMENT[s]?.to === incident.target)) : segmentId ? NETWORK.circuits.filter((c) => c.path.includes(segmentId)) : [];
  const circuits = riding.map((c) => {
    const status = live.get(c.id)?.status ?? "up";
    let state;
    if (kind === "cut") {
      const base = !resolved && (status === "down" || status === "rerouted") ? status : downIds.has(c.id) ? "down" : reroutedIds.has(c.id) ? "rerouted" : c.protection && !c.protection.includes(segmentId) ? "rerouted" : "down";
      state = resolved ? (base === "down" ? "restored" : "reverted") : base;
    } else state = resolved ? "up" : c.protection ? "protected" : "at-risk";
    const client = clientOfCircuit(c);
    const backup = {
      down: c.protection ? `Down: its diverse route (${via(c.protection)}) is cut too` : "Down: no diverse route",
      rerouted: `On its diverse route via ${via(c.protection)}`,
      restored: "Back in service",
      reverted: "Back on its primary route",
      protected: `Protected: diverse route via ${via(c.protection)} ready`,
      "at-risk": "No diverse route: down if this fails",
      up: "Up",
    }[state];
    const profile = slaProfileOf(c);
    return { id: c.id, client: c.client, clientId: client?.id ?? null, short: shortOf(c), contact: c.contact, sector: client?.sector ?? null, type: c.type, bandwidth: c.bandwidth, criticality: c.criticality, monthlyQar: c.monthlyQar, sla: profile, slaLabel: SLA_PROFILES[profile].label, group: priorityGroupOf(c), state, backup, protection: c.protection, fibres: fibresOf(c), wasDown: downIds.has(c.id) || (kind === "cut" && state === "down") };
  });
  circuits.sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state] || CRITICALITY[b.criticality] - CRITICALITY[a.criticality] || b.monthlyQar - a.monthlyQar);
  const groups = PRIORITY_GROUPS.map((g) => {
    const mine = circuits.filter((c) => c.group === g.key);
    return { ...g, circuits: mine, down: mine.filter((c) => c.state === "down").length, rerouted: mine.filter((c) => c.state === "rerouted").length };
  }).filter((g) => g.circuits.length);
  const clients = [];
  for (const c of circuits) {
    let entry = clients.find((x) => x.client === c.client);
    if (!entry) clients.push((entry = { client: c.client, id: c.clientId, short: c.short, contact: c.contact, sector: c.sector, circuits: [], down: 0, rerouted: 0, critical: false, group: c.group }));
    entry.circuits.push(c.id);
    if (c.state === "down") entry.down++;
    if (c.state === "rerouted") entry.rerouted++;
    if (c.criticality === "critical") entry.critical = true;
    if (PRIORITY_GROUPS.findIndex((g) => g.key === c.group) < PRIORITY_GROUPS.findIndex((g) => g.key === entry.group)) entry.group = c.group;
  }
  clients.sort((a, b) => PRIORITY_GROUPS.findIndex((g) => g.key === a.group) - PRIORITY_GROUPS.findIndex((g) => g.key === b.group) || b.down - a.down || a.client.localeCompare(b.client));
  // 5G sites: their named backhaul circuit decides; otherwise their hub, when this cut leaves it without a path to the core.
  const isolated = kind === "cut" && segmentId && !resolved ? isolatedBy(segmentId, snapshot) : new Set();
  const ids = new Set(riding.map((c) => c.id));
  const cells = (snapshot.cells ?? []).filter((x) => (x.circuit && ids.has(x.circuit)) || (!x.circuit && isolated.has(x.hub)) || (kind === "power" && x.hub === incident.target));
  const byOperator = {};
  for (const x of cells) {
    const op = (byOperator[x.operator] ??= { operator: x.operator, offAir: 0, rerouted: 0, battery: 0, atRisk: 0 });
    if (x.status === "down") op.offAir++;
    else if (x.status === "rerouted") op.rerouted++;
    else if (x.status === "battery") op.battery++;
    else if (!resolved) op.atRisk++;
  }
  // Homes: fibre-to-the-home cells cut off by this fault (near the cut, or behind a hub it isolates; a hub on batteries).
  let homes = 0;
  const hexes = snapshot.coverage?.cells ?? [];
  hexes.forEach((h, i) => {
    const hub = NETWORK.hexes[i]?.hub;
    if (kind === "cut" && h[4] === 1 && ((Number.isFinite(incident.lat) && kmBetween([h[0], h[1]], [incident.lat, incident.lon]) < 1.5) || isolated.has(hub))) homes += h[2];
    if (kind === "power" && h[4] === 2 && hub === incident.target) homes += h[2];
  });
  const count = (state) => circuits.filter((c) => c.state === state).length;
  return {
    kind,
    segment: segmentId,
    circuits,
    groups,
    clients,
    totals: { circuits: circuits.length, down: count("down"), rerouted: count("rerouted"), atRisk: count("at-risk"), critical: circuits.filter((c) => c.criticality === "critical").length, criticalDown: circuits.filter((c) => c.state === "down" && c.criticality === "critical").length, clients: clients.length, mrcDownQar: circuits.filter((c) => c.state === "down").reduce((s, c) => s + c.monthlyQar, 0) },
    cells: { offAir: cells.filter((x) => x.status === "down").length, rerouted: cells.filter((x) => x.status === "rerouted").length, battery: cells.filter((x) => x.status === "battery").length, atRisk: resolved ? 0 : cells.filter((x) => !["down", "rerouted", "battery"].includes(x.status)).length, byOperator: Object.values(byOperator) },
    homes,
    isolated: [...isolated].map((id) => ({ id, name: SITE[id]?.name ?? id })),
  };
}
// ---------- who does what (QNBN's people, its AI agents and its partners) ----------
const PACK = Object.fromEntries(TELECOM.contacts.map((c) => [c.key, c]));
const SPEC = Object.fromEntries((TELECOM.specialists ?? []).map((s) => [s.ref, s]));
const agentOf = (role) => ({ kind: "agent", key: role, name: TELECOM.agents[role]?.name ?? role, title: TELECOM.agents[role]?.title ?? "AI agent", portrait: `/agents/${role}.webp` });
const specialistOf = (ref) => ({ kind: "agent", key: `x_${ref}`, ref, name: SPEC[ref]?.name ?? ref, title: SPEC[ref]?.title ?? "AI specialist", portrait: SPEC[ref]?.portrait ?? null });
const personOf = (key, extra = {}) => ({ kind: "person", key, name: PACK[key]?.name ?? key, title: PACK[key]?.role ?? null, organisation: PACK[key]?.organisation ?? null, ...extra });
const partnerOf = (name, title) => ({ kind: "partner", key: null, name, title });
const systemOf = (name, title = "Monitoring") => ({ kind: "system", key: null, name, title });
export const PEOPLE = {
  yousef: agentOf("operations"),
  karim: agentOf("transport"),
  amira: agentOf("finance"),
  layla: agentOf("concierge"),
  aya: specialistOf("aya"),
  basel: specialistOf("basel"),
  ziad: specialistOf("ziad"),
  rania: specialistOf("rania"),
  manager: personOf("c_noc_manager", { name: "Dr. Mariam Al-Sulaiti" }),
  duty: personOf("c_duty_engineer"),
  standby: personOf("c_standby_engineer"),
  splicer: personOf("c_splicing_lead"),
  ashghal: personOf("c_ashghal_engineer"),
  regulatory: personOf("c_regulatory"),
  accounts: personOf("c_account_manager"),
  procurement: personOf("c_procurement"),
  facilities: personOf("c_co_facilities"),
  cra: personOf("c_cra"),
};
// Gulf FiberWorks' crews (the 24/7 splicing contractor) and where the spare cable drums and closures are kept.
const CREWS = [
  { name: "Gulf FiberWorks splicing crew A", base: "Doha (Salwa Road yard)", at: [25.236, 51.468], night: false },
  { name: "Gulf FiberWorks splicing crew B", base: "Lusail", at: [25.42, 51.492], night: false },
  { name: "Gulf FiberWorks night crew C", base: "Al Wakrah", at: [25.172, 51.598], night: true },
];
const STORES = [
  { name: "Lusail CO store", site: "CO-LS" },
  { name: "Msheireb CO store", site: "CO-MS" },
];
const SOUTH_WEST = new Set(["Al Wakrah & the south", "Al Rayyan & the west"]);
const CONTRACTOR_RULES = [
  [/lusail/i, "Lusail Infra Contractors"],
  [/pipeline|qatarenergy/i, "Gulf Pipeline Services"],
  [/mesaieed|port|qterminals/i, "Mesaieed Earthmoving"],
  [/kahramaa|\bkv\b|water main|cable replacement/i, "Peninsula Utilities Works"],
  [/al sadd|al waab|c-ring|d-ring/i, "Al Sadd Civil Engineering"],
  [/salwa|shamal|coastal|road/i, "Doha Roadworks Co."],
];
/** The contractor working under a dig permit (claims are against the works' contractor, not the authority). */
export function contractorFor(permit, rand = seeded(hash(permit?.id ?? "unknown"))) {
  const text = `${permit?.holder ?? ""} ${permit?.project ?? ""}`;
  return CONTRACTOR_RULES.find(([re]) => re.test(text))?.[1] ?? CONTRACTORS[Math.floor(rand() * CONTRACTORS.length) % CONTRACTORS.length];
}

/**
 * Everything about an incident the room keeps from its first minute: the cable and the break (km, the nearest manhole,
 * the road), the dig permit near it and its contractor, the crews and their ETA, the splicing work and the references
 * (Ashghal's emergency permit, the work order, the CRA's reference), all deterministic for the incident.
 */
export function factsFor(incident, { mi = null, permits = [] } = {}) {
  const rand = seeded(hash(`warroom:${incident.id}`));
  const kind = incident.kind;
  const closure = kind === "water" ? (CLOSURE[incident.target] ?? null) : null;
  const segmentId = segmentOfIncident(incident) ?? (SEGMENT[mi?.segment] ? mi.segment : null);
  const seg = segmentId ? SEGMENT[segmentId] : null;
  const site = kind === "power" ? (SITE[incident.target] ?? SITE[mi?.site] ?? null) : null;
  const km = incident.km != null && Number.isFinite(Number(incident.km)) ? round(Number(incident.km), 2) : closure ? closure.km : seg ? round(seg.lengthKm * 0.45, 2) : null;
  const point = Number.isFinite(incident.lat) && Number.isFinite(incident.lon) ? [incident.lat, incident.lon] : seg ? networkAlong(seg.points, km).point : site ? [site.lat, site.lon] : [25.3, 51.5];
  const from = seg ? SITE[seg.from] : site;
  const to = seg ? SITE[seg.to] : null;
  const near = closure ?? (seg ? NETWORK.closures.filter((c) => c.segment === seg.id).sort((a, b) => Math.abs(a.km - km) - Math.abs(b.km - km))[0] : null) ?? null;
  const manhole = near ? { closure: near.id, manhole: near.manhole, km: near.km, distanceM: Math.round(Math.abs(near.km - km) * 1000), towards: near.km >= km ? (to?.name ?? null) : (from?.name ?? null), lat: near.lat, lon: near.lon } : null;
  const road = seg ? (/\(([^)]+)\)/.exec(seg.name)?.[1] ?? null) : null;
  // The dig permit near the break: the twin's register first, then QNBN's records of the permits active on the cable.
  const nearest = (list) => list.filter((p) => p.segment === seg?.id && Number.isFinite(p.km) && Math.abs(p.km - km) < 1.2).sort((a, b) => Math.abs(a.km - km) - Math.abs(b.km - km))[0] ?? null;
  const twinPermit = seg && ["cut", "dig"].includes(kind) ? nearest(NETWORK.permits) : null;
  const record = twinPermit ? (permits.find((p) => p.id === twinPermit.id) ?? null) : seg && ["cut", "dig"].includes(kind) ? nearest(permits.filter((p) => p.state === "active")) : null;
  const base = twinPermit ?? record;
  const permit = base ? { id: base.id, holder: base.holder, authority: record?.authority ?? base.holder.split(" · ")[0], project: record?.project ?? base.holder.split(" · ")[1] ?? base.holder, km: base.km, distanceM: Math.round(Math.abs(base.km - km) * 1000), startsAt: record?.startsAt ?? null, endsAt: record?.endsAt ?? null, lat: base.lat, lon: base.lon } : null;
  const contractor = ["cut", "dig"].includes(kind) ? contractorFor(permit, rand) : null;
  const region = regionOf({ lat: point[0], lon: point[1] });
  const opened = toMs(incident.at) ?? Date.now();
  const night = isNight(opened);
  const crews = CREWS.filter((c) => night || !c.night).map((c) => ({ ...c, km: kmBetween(c.at, point) })).sort((a, b) => a.km - b.km);
  const crew = kind === "power" ? { name: "Gulf MEP Services", base: "Doha (Industrial Area)", km: kmBetween([25.2, 51.432], point), at: [25.2, 51.432] } : crews[0];
  const crewEta = Math.round(clamp(12 + crew.km * 1.1 + rand() * 6, 14, 95));
  const engineer = kind === "power" ? PEOPLE.facilities : SOUTH_WEST.has(region) ? PEOPLE.standby : PEOPLE.duty;
  const engineerEta = Math.max(10, crewEta + Math.round(rand() * 8) - 4);
  const store = STORES.map((s) => ({ ...s, km: kmBetween([SITE[s.site].lat, SITE[s.site].lon], point) })).sort((a, b) => a.km - b.km)[0];
  const fibres = seg?.fibres ?? 0;
  const teams = kind === "cut" && fibres >= 144 ? 2 : 1;
  const total = kind === "cut" ? fibres : kind === "degrade" || kind === "water" ? (fibres >= 144 ? 24 : 12) : 0;
  const rate = round((teams === 2 ? 2 : 1.2) * (0.92 + rand() * 0.16), 2);
  const setupMin = kind === "water" ? Math.round(32 + rand() * 12) : Math.round(18 + rand() * 7);
  const trenchM = 6 + Math.round(rand() * 4);
  const day = dohaDay(opened);
  const yy = day.slice(2, 4);
  // The same references the partners' own agents give (server/agent-mesh.js reads them from the same seeds).
  const ashghalRef = `EXC-${yy}-${4000 + Math.floor(seeded(hash(`ashghal-permits:${day}:${segmentId ?? ""}`))() * 900)}`;
  const craRef = `CRA-INC-${day.slice(0, 4)}-${String(100 + Math.floor(seeded(hash(`cra-reporting:${day}:${segmentId ?? site?.id ?? ""}`))() * 899))}`;
  const refs = { emergencyPermit: ["cut"].includes(kind) ? ashghalRef : null, stopWork: permit || kind === "dig" || kind === "cut" ? `SWN-${yy}-${String(2000 + Math.floor(rand() * 7000))}` : null, workOrder: `GFW-WO-${yy}${String(1000 + Math.floor(rand() * 8999))}`, purchaseOrder: `PO-${yy}-${String(7000 + Math.floor(rand() * 2900))}`, cra: craRef, rfo: mi ? `RFO-${String(mi).replace(/^MI-/, "")}` : `RFO-${yy}-${String(500 + (hash(incident.id) % 400))}` };
  const splices = total * (kind === "cut" ? 2 : 1);
  const spendQar = kind === "cut" ? Math.round((RATES.callOut * (night ? 1 + RATES.nightSurcharge : 1) + trenchM * RATES.excavationMetre + splices * RATES.splice + 2 * (RATES.closure(fibres) + RATES.jointSetup) + 60 * RATES.cablePerMetre(fibres) + 6 * RATES.crewHour + RATES.otdr) / 100) * 100 : kind === "power" ? 18500 : 9800;
  const plan = plannedFor(kind, { rand, crewEta, setupMin, total, rate });
  return {
    kind,
    segmentId,
    segment: seg ? { id: seg.id, name: seg.name, fibres: seg.fibres, tier: seg.tier, ring: seg.ring, lengthKm: seg.lengthKm, from: seg.from, to: seg.to, fromName: from?.name ?? seg.from, toName: to?.name ?? seg.to } : null,
    site: site ? { id: site.id, name: site.name, kind: site.kind, detail: site.detail } : null,
    closure: closure ? { id: closure.id, manhole: closure.manhole, km: closure.km } : null,
    km,
    point: [round(point[0], 5), round(point[1], 5)],
    road: road && !/diverse|feed/i.test(road) ? road : null,
    region,
    manhole,
    permit,
    unauthorised: kind === "cut" && !permit,
    contractor,
    accuracyM: km != null ? Math.round(4 + km * 1.6) : null,
    night,
    crew: { name: crew.name, base: crew.base, km: round(crew.km, 1), eta: crewEta, at: crew.at },
    engineer: { ...engineer, eta: engineerEta },
    store: store ? { name: store.name, site: store.site } : null,
    trenchM,
    splice: { total, lit: seg ? Math.min(total, litOf(seg)) : 0, teams, rate, setupMin, splices },
    loss: { avg: round(0.03 + rand() * 0.02, 3), max: round(0.07 + rand() * 0.04, 2) },
    refs,
    spendQar,
    plan,
    alarm: clip(incident.alarm ?? "", 600) || null,
    reroute: incident.reroute ? { segments: incident.reroute.segments ?? [], km: incident.reroute.km ?? null, points: (incident.reroute.points ?? []).slice(0, 200) } : null,
    runbook: NETWORK_RUNBOOKS[`${kind}:${incident.target}`] ?? NETWORK_RUNBOOKS[kind] ?? null,
  };
}

/** How long each stage takes when the agents run it (minutes of the time it stands for), deterministic per incident. */
function plannedFor(kind, { rand, crewEta, setupMin, total, rate }) {
  const r = (lo, hi) => lo + Math.round(rand() * (hi - lo));
  const splice = Math.round(setupMin + total / rate);
  if (kind === "cut") {
    const permit = r(12, 18);
    return { acknowledged: r(2, 4), located: r(4, 7), dispatched: r(3, 6), permit, onsite: Math.max(4, crewEta + r(2, 5) - permit), excavated: r(35, 55), splicing: splice, tested: r(15, 25), restored: r(4, 8) };
  }
  if (kind === "power") return { acknowledged: r(2, 4), located: r(3, 6), dispatched: r(3, 5), onsite: Math.max(8, crewEta), generator: r(20, 35), restored: r(30, 55) };
  if (kind === "dig") return { acknowledged: r(2, 4), located: r(3, 5), stopped: r(6, 12), dispatched: r(3, 5), onsite: Math.max(8, crewEta), protected: r(20, 40), restored: r(5, 10) };
  if (kind === "water") return { acknowledged: r(4, 8), located: r(5, 8), dispatched: r(5, 8), onsite: Math.max(8, crewEta), resealed: splice, tested: r(15, 20), restored: r(4, 6) };
  return { acknowledged: r(3, 6), located: r(6, 10), dispatched: r(5, 8), onsite: Math.max(8, crewEta), splicing: splice, tested: r(15, 20), restored: r(4, 6) };
}

const S = (key, label, owner, targetMin, extra = {}) => ({ key, label, owner, targetMin, ...extra });
/** QNBN's runbook for the fault, stage by stage: who owns each one and its target (minutes from the stage before). */
// An outage gets a reason-for-outage report; a near miss or a repair before any outage gets an incident report.
export const reportOf = (kind) => (kind === "cut" || kind === "power" ? { name: "Reason-for-outage report", short: "RFO sent" } : { name: "Incident report", short: "Incident report sent" });
export function planFor(kind, f) {
  const crew = partnerOf(f.crew?.name ?? "Gulf FiberWorks", "Gulf FiberWorks · 24/7 splicing contractor");
  const rfo = S("rfo", reportOf(kind).short, PEOPLE.rania, null, { approver: PEOPLE.manager, note: "Within 5 working days, signed off by the duty NOC manager" });
  if (kind === "cut")
    return [
      S("detected", "Detected", systemOf("Remote fibre test system (RFTS)"), 0, { note: "Loss of signal, located by OTDR" }),
      S("acknowledged", "Acknowledged · P1 declared", PEOPLE.manager, 15, { dueMin: 15, note: "P1: response within 15 minutes" }),
      S("located", "Located (OTDR)", PEOPLE.yousef, 15, { note: "The OTDR distance matched to the route records and the dig permits" }),
      S("dispatched", "Crew dispatched", PEOPLE.karim, 15, { note: `${f.engineer?.name ?? "The duty field engineer"} and ${f.crew?.name ?? "a splicing crew"}` }),
      S("permit", "Emergency dig permit", PEOPLE.basel, 45, { partner: "Ashghal Permits Agent (A2A)", note: "Emergency excavation permit from Ashghal" }),
      S("onsite", "On site", f.engineer ?? PEOPLE.duty, 60, { dueMin: 120, note: "P1: engineer on site within 2 hours" }),
      S("excavated", "Excavated", { ...crew, title: "Gulf FiberWorks · civil works" }, 60, { note: `About ${f.trenchM ?? 8} m of trench to the duct` }),
      S("splicing", "Splicing", { ...crew, title: `Gulf FiberWorks · ${f.splice?.teams ?? 1} splicing team${(f.splice?.teams ?? 1) > 1 ? "s" : ""}` }, spliceTarget(f), { splice: true, note: "Life-safety and critical circuits first" }),
      S("tested", "Tested (OTDR)", PEOPLE.yousef, 30, { note: "Bidirectional OTDR at 1310 and 1550 nm" }),
      S("restored", "Restored", PEOPLE.yousef, 15, { dueMin: 240, note: "P1: service restored within 4 hours (the circuits come back as their fibres are spliced)" }),
      rfo,
    ];
  if (kind === "power")
    return [
      S("detected", "Detected", systemOf("NMS · power and environment"), 0, { note: "Mains failed and the standby generator did not start" }),
      S("acknowledged", "Acknowledged · P1 declared", PEOPLE.manager, 15, { dueMin: 15, note: "P1: response within 15 minutes" }),
      S("located", "Assessed", PEOPLE.aya, 15, { note: "Battery autonomy and what rides on the site" }),
      S("dispatched", "MEP contractor dispatched", PEOPLE.karim, 15, { note: "Gulf MEP Services with a portable generator" }),
      S("onsite", "On site", PEOPLE.facilities, 60, { dueMin: 120, note: "P1: engineer on site within 2 hours" }),
      S("generator", "Portable generator running", partnerOf("Gulf MEP Services", "Power and cooling contractor"), 45),
      S("restored", "Mains restored", PEOPLE.yousef, 60, { dueMin: 240, note: "P1 restoration target: 4 hours" }),
      rfo,
    ];
  if (kind === "dig")
    return [
      S("detected", "Detected", systemOf("DAS · distributed acoustic sensing"), 0, { note: "Mechanical excavation next to the duct" }),
      S("acknowledged", "Acknowledged · P2", PEOPLE.manager, 30, { dueMin: 30, note: "P2: response within 30 minutes" }),
      S("located", "Located (DAS)", PEOPLE.aya, 15),
      S("stopped", "Works stopped", PEOPLE.basel, 30, { partner: "Ashghal Permits Agent (A2A)", note: "Stop-work notice through Ashghal" }),
      S("dispatched", "Engineer dispatched", PEOPLE.karim, 15),
      S("onsite", "On site", f.engineer ?? PEOPLE.duty, 60, { dueMin: 120 }),
      S("protected", "Duct marked and protected", f.engineer ?? PEOPLE.duty, 60),
      S("restored", "Cleared", PEOPLE.yousef, 15),
      rfo,
    ];
  if (kind === "water")
    return [
      S("detected", "Detected", systemOf("IoT · splice closure sensors"), 0, { note: "Humidity rising after rain" }),
      S("acknowledged", "Acknowledged · P3", PEOPLE.manager, 60, { dueMin: 60 }),
      S("located", "Located", PEOPLE.aya, 30),
      S("dispatched", "Crew dispatched", PEOPLE.karim, 30),
      S("onsite", "On site", f.engineer ?? PEOPLE.duty, 90),
      S("resealed", "Closure resealed", { ...crew, title: "Gulf FiberWorks · splicing team" }, 120, { splice: true, note: "Pumped out, dried, wet splices replaced" }),
      S("tested", "Tested (OTDR)", PEOPLE.yousef, 30),
      S("restored", "Restored", PEOPLE.yousef, 15, { dueMin: 1440, note: "P3: restoration within 24 hours" }),
      rfo,
    ];
  return [
    S("detected", "Detected", systemOf("RFTS · OTDR trend"), 0, { note: "Loss rising before the fibre breaks" }),
    S("acknowledged", "Acknowledged · P2", PEOPLE.manager, 30, { dueMin: 30, note: "P2: response within 30 minutes" }),
    S("located", "Located (OTDR)", PEOPLE.yousef, 30),
    S("dispatched", "Crew dispatched", PEOPLE.karim, 30),
    S("onsite", "On site", f.engineer ?? PEOPLE.duty, 60),
    S("splicing", "Re-splicing", { ...crew, title: "Gulf FiberWorks · splicing team" }, spliceTarget(f), { splice: true }),
    S("tested", "Tested (OTDR)", PEOPLE.yousef, 30),
    S("restored", "Loss back to baseline", PEOPLE.yousef, 15, { dueMin: 480, note: "P2 restoration target: 8 hours" }),
    rfo,
  ];
}
// The crew's set-up and splicing time at its rate, with 15% in hand (QNBN's planning norm for emergency joints).
const spliceTarget = (f) => Math.round((f.splice?.setupMin ?? 20) + ((f.splice?.total ?? 96) / (f.splice?.rate || 1.2)) * 1.15);
const spliceKeyOf = (kind) => (kind === "water" ? "resealed" : kind === "cut" || kind === "degrade" ? "splicing" : null);
// ---------- the room ----------
/** The order the cable's fibres are spliced in: life-safety and critical government, then mobile backhaul, then enterprise, then the rest. */
function spliceGroups(facts, circuits) {
  const s = facts.splice;
  if (!s.total) return [];
  if (facts.kind !== "cut") return [{ key: "tube", label: `The affected tube (${s.total} fibres)`, from: 0, to: s.total, circuits: [] }];
  const groups = [];
  let at = 0;
  for (const g of PRIORITY_GROUPS) {
    const mine = circuits.filter((c) => c.group === g.key).sort((a, b) => (a.state === "down" ? 0 : 1) - (b.state === "down" ? 0 : 1) || CRITICALITY[b.criticality] - CRITICALITY[a.criticality] || b.monthlyQar - a.monthlyQar);
    if (!mine.length || at >= s.total) continue;
    const from = at;
    const list = mine.map((c) => {
      const one = { id: c.id, short: c.short, down: c.state === "down", from: at, to: Math.min(s.total, at + c.fibres) };
      at = one.to;
      return one;
    });
    groups.push({ key: g.key, label: g.label, from, to: at, circuits: list });
  }
  const lit = Math.max(at, s.lit);
  if (lit > at) {
    groups.push({ key: "lit", label: "Other lit fibres", detail: "GPON feeders, per-site backhaul and cross-connects", from: at, to: lit, circuits: [] });
    at = lit;
  }
  if (s.total > at) groups.push({ key: "spare", label: "Spare (dark) fibres", from: at, to: s.total, circuits: [] });
  return groups;
}
const affectingOf = (impact, kind) => kind === "cut" || impact.totals.down > 0 || impact.cells.offAir > 0;
// The CRA hears of a service-affecting incident that touches the government's network (UGN) or many clients.
const nationalOf = (impact, kind) => affectingOf(impact, kind) && (impact.groups.some((g) => g.key === "life-safety") || impact.totals.clients >= 3);
const summaryOf = (impact, kind) => ({ circuits: impact.totals.circuits, down: impact.totals.down, rerouted: impact.totals.rerouted, atRisk: impact.totals.atRisk, criticalDown: impact.totals.criticalDown, clients: impact.totals.clients, lifeSafety: impact.groups.find((g) => g.key === "life-safety")?.circuits.length ?? 0, cellsOffAir: impact.cells.offAir, cellsRerouted: impact.cells.rerouted, cellsBattery: impact.cells.battery, homes: impact.homes, affecting: affectingOf(impact, kind), national: nationalOf(impact, kind) });
// Clients hear of every P1 and of anything that affects their services; a near miss or a preventive repair needs no notice.
const notifies = (room) => SEVERITY[room.kind] === "P1" || Boolean(room.summary?.affecting);

/** A new war room for an incident the twin (or QNBN's records) opened: stage one (detected) done, the rest to come. */
export function newRoom(incident, { mi = null, permits = [], snapshot = {}, source = "twin" } = {}) {
  const facts = factsFor(incident, { mi: mi?.id ?? null, permits });
  const opened = toMs(incident.at) ?? Date.now();
  const impact = incidentImpact(incident, snapshot, null);
  facts.splice.groups = spliceGroups(facts, impact.circuits);
  const plan = planFor(incident.kind, facts);
  const room = {
    id: incident.id,
    twinId: source === "twin" ? incident.id : null,
    mi: mi?.id ?? null,
    source,
    kind: incident.kind,
    severity: SEVERITY[incident.kind] ?? "P2",
    label: KIND_LABEL[incident.kind] ?? "Major incident",
    title: clip(incident.title ?? mi?.title ?? `${KIND_LABEL[incident.kind] ?? "Fault"} on ${incident.target}`, 160),
    target: incident.target,
    segmentId: facts.segmentId,
    siteId: facts.site?.id ?? null,
    closureId: facts.closure?.id ?? null,
    openedAt: iso(opened),
    km: facts.km,
    lat: facts.point[0],
    lon: facts.point[1],
    clock: { realAt: opened, repAt: opened, speed: 1 },
    status: "active",
    stages: plan.map((s) => ({ key: s.key, at: s.key === "detected" ? iso(opened) : null, by: s.key === "detected" ? s.owner.name : null, auto: false, note: null })),
    facts,
    downIds: incident.kind === "cut" ? impact.circuits.filter((c) => c.state === "down").map((c) => c.id) : [],
    reroutedIds: incident.kind === "cut" ? impact.circuits.filter((c) => c.state === "rerouted").map((c) => c.id) : [],
    summary: summaryOf(impact, incident.kind),
    peak: { cellsOffAir: impact.cells.offAir, cellsRerouted: impact.cells.rerouted, cellsBattery: impact.cells.battery, homes: impact.homes },
    events: [],
    comms: { updates: [], nextUpdateAt: iso(opened + FIRST_NOTICE_MIN * MIN), cra: [] },
    a2a: [],
    autopilot: { on: false, since: null, by: null, schedule: null, speed: 1, completedAt: null },
    missionId: incident.missionId ?? mi?.missionId ?? null,
    alarmId: incident.alarmId ?? null,
    escalations: { director: null, ceo: null },
    splicing: { groups: [], milestone: 0 },
    locate: null,
    trace: null,
    rfo: null,
    claim: null,
    restoredAt: null,
    closedAt: null,
  };
  for (const e of narrate(room, "detected", opened)) pushEvent(room, { ...e, at: opened, stage: "detected", real: opened });
  if (!notifies(room)) room.comms.nextUpdateAt = null;
  return room;
}

// The room's own clock: the time it stands for runs faster while the agents run the restoration.
export const repNow = (room, now = Date.now()) => room.clock.repAt + (now - room.clock.realAt) * room.clock.speed;
function reanchor(room, now, speed) {
  room.clock = { realAt: now, repAt: repNow(room, now), speed };
}
export const stageOf = (room, key) => room.stages.find((s) => s.key === key) ?? null;
const stageAt = (room, key) => toMs(stageOf(room, key)?.at);
function pushEvent(room, { at, real = null, stage = null, who = null, tone = "info", text, channel = null }) {
  const owner = who && typeof who === "object" ? who : null;
  room.events.push({ n: (room.events.at(-1)?.n ?? 0) + 1, at: iso(at), real: iso(real ?? Date.now()), stage, who: owner?.name ?? who ?? null, kind: owner?.kind ?? null, key: owner?.key ?? null, portrait: owner?.portrait ?? null, title: owner?.title ?? null, tone, channel, text: clip(text, 420) });
  if (room.events.length > 160) room.events.splice(0, room.events.length - 160);
}

/** When each stage ended (or is expected to): the recorded times, then the plan from the stage under way. */
export function project(room, rep) {
  const plan = planFor(room.kind, room.facts);
  const out = {};
  let prev = toMs(room.openedAt);
  let current = room.status === "active";
  for (const s of plan) {
    const at = stageAt(room, s.key);
    if (at != null) {
      out[s.key] = { start: prev, end: at, done: true };
      prev = at;
      continue;
    }
    if (s.key === "rfo" || room.status !== "active") {
      out[s.key] = { start: prev, end: null, done: false };
      continue;
    }
    const planned = room.facts.plan?.[s.key] ?? s.targetMin ?? 10;
    let end = prev + planned * MIN;
    if (current) {
      if (end <= rep) end = rep + Math.max(1, Math.round(planned * 0.15)) * MIN;
      current = false;
    }
    out[s.key] = { start: prev, end, done: false };
    prev = end;
  }
  return out;
}

/** The splicing (or re-splicing) at a moment: fibres done, each priority group's and circuit's time, and the losses. */
export function spliceView(room, rep, proj = project(room, rep)) {
  const s = room.facts.splice;
  const key = spliceKeyOf(room.kind);
  if (!key || !s?.total) return null;
  const plan = planFor(room.kind, room.facts);
  const i = plan.findIndex((p) => p.key === key);
  const startedAt = stageAt(room, plan[i - 1].key);
  const doneAt = stageAt(room, key);
  const start = startedAt ?? proj[key]?.start ?? null;
  const timeOf = (k) => (start == null ? null : Math.min(start + (s.setupMin + k / s.rate) * MIN, doneAt ?? Infinity));
  const done = doneAt != null ? s.total : startedAt != null ? clamp(Math.floor(((rep - startedAt) / MIN - s.setupMin) * s.rate), 0, s.total) : 0;
  const groups = (s.groups ?? []).map((g) => ({ ...g, done: clamp(done - g.from, 0, g.to - g.from), doneAt: done >= g.to ? iso(timeOf(g.to)) : null, projectedAt: iso(timeOf(g.to)), circuits: g.circuits.map((c) => ({ ...c, doneAt: done >= c.to ? iso(timeOf(c.to)) : null, projectedAt: iso(timeOf(c.to)) })) }));
  return { key, label: plan[i].label, total: s.total, lit: s.lit, done, teams: s.teams, rate: s.rate, setupMin: s.setupMin, splices: s.splices, startedAt: iso(startedAt), doneAt: iso(doneAt), projectedDoneAt: iso(timeOf(s.total)), groups, loss: done >= s.total ? room.facts.loss : null };
}

/** When each circuit that went down is (or will be) back: the moment its fibres are spliced, else the restoration. */
function circuitTimes(room, splice, proj) {
  const out = {};
  const restored = toMs(room.restoredAt);
  for (const g of splice?.groups ?? []) for (const c of g.circuits) out[c.id] = { restoredAt: toMs(c.doneAt) ?? restored, projectedAt: toMs(c.doneAt) ?? toMs(c.projectedAt) ?? proj.restored?.end ?? null };
  for (const id of room.downIds ?? []) out[id] ??= { restoredAt: restored, projectedAt: restored ?? proj.restored?.end ?? null };
  return out;
}

const creditPart = ({ hours, hoursOver, share, amount }) => ({ hours, hoursOver, share, amount });
/** The service credits at stake on the circuits that went down: if restored now, at the ETA, the cap and the next step. */
export function roomCredits(room, rep, times = {}) {
  const opened = toMs(room.openedAt);
  const rows = [];
  for (const id of room.downIds ?? []) {
    const c = CIRCUIT[id];
    if (!c) continue;
    const t = times[id] ?? {};
    const actual = t.restoredAt != null && t.restoredAt <= rep ? t.restoredAt : null;
    const projected = actual ?? t.projectedAt ?? null;
    const now = circuitCredit(c, opened, actual ?? rep);
    const eta = projected != null ? circuitCredit(c, opened, projected) : now;
    const steps = creditSteps(c, opened);
    rows.push({ id, client: c.client, clientId: clientOfCircuit(c)?.id ?? null, short: shortOf(c), type: c.type, monthlyQar: c.monthlyQar, profile: now.profile, profileLabel: SLA_PROFILES[now.profile].label, targetH: now.targetH, working: now.working, dueAt: iso(steps[0].at), restoredAt: iso(actual), projectedAt: iso(projected), now: creditPart(now), atEta: creditPart(eta), steps: steps.map((s) => ({ at: iso(s.at), share: s.share, amount: s.amount })) });
  }
  const byClient = [];
  for (const r of rows) {
    let e = byClient.find((x) => x.client === r.client);
    if (!e) byClient.push((e = { client: r.client, clientId: r.clientId, short: r.short, circuits: 0, monthlyQar: 0, now: 0, atEta: 0 }));
    e.circuits++;
    e.monthlyQar += r.monthlyQar;
    e.now += r.now.amount;
    e.atEta += r.atEta.amount;
  }
  const next = rows
    .filter((r) => !r.restoredAt)
    .flatMap((r) => r.steps.filter((s) => toMs(s.at) > rep).map((s) => ({ ...s, circuit: r.id, client: r.short, extra: s.amount - r.now.amount })))
    .sort((a, b) => toMs(a.at) - toMs(b.at))[0] ?? null;
  const top = SLA.credits.at(-1)[1];
  return { now: rows.reduce((s, r) => s + r.now.amount, 0), atEta: rows.reduce((s, r) => s + r.atEta.amount, 0), cap: rows.reduce((s, r) => s + Math.round(r.monthlyQar * top), 0), mrcDownQar: rows.reduce((s, r) => s + r.monthlyQar, 0), next, circuits: rows, byClient, rule: creditRule() };
}

const ownerOut = (o) => (o ? { kind: o.kind, key: o.key ?? null, name: o.name, title: o.title ?? null, portrait: o.portrait ?? null, organisation: o.organisation ?? null } : null);
function stageRows(room, plan, proj, rep) {
  const opened = toMs(room.openedAt);
  let seen = false;
  return plan.map((s, i) => {
    const st = stageOf(room, s.key) ?? {};
    const at = toMs(st.at);
    const startedAt = i === 0 ? opened : (proj[s.key]?.start ?? null);
    let state = at != null ? "done" : "pending";
    if (state === "pending" && !seen && (room.status === "active" || (s.key === "rfo" && room.status === "restored"))) {
      state = "current";
      seen = true;
    }
    const durationMin = at != null && startedAt != null ? (at - startedAt) / MIN : state === "current" && startedAt != null ? (rep - startedAt) / MIN : null;
    const dueAt = s.dueMin != null ? opened + s.dueMin * MIN : s.key === "rfo" && room.restoredAt ? addWorkingDays(toMs(room.restoredAt), 5) : null;
    return {
      key: s.key,
      label: s.label,
      owner: ownerOut(s.owner),
      approver: ownerOut(s.approver),
      partner: s.partner ?? null,
      note: st.note ?? s.note ?? null,
      at: st.at ?? null,
      by: st.by ?? null,
      auto: Boolean(st.auto),
      state,
      startedAt: iso(startedAt),
      durationMin: durationMin == null ? null : round(durationMin, 1),
      targetMin: s.targetMin ?? null,
      late: s.targetMin != null && durationMin != null && durationMin > s.targetMin,
      dueAt: iso(dueAt),
      dueMet: dueAt == null ? null : at != null ? at <= dueAt : rep > dueAt ? false : null,
      projectedAt: at == null ? iso(proj[s.key]?.end) : null,
      splice: Boolean(s.splice),
    };
  });
}

function crewsOf(room, rep) {
  const f = room.facts;
  const d = stageAt(room, "dispatched");
  const o = stageAt(room, "onsite");
  const done = room.status !== "active";
  const status = (eta) => (done ? "Released" : o != null ? "On site" : d != null ? `En route · ETA ${clockOf(d + eta * MIN)}` : "Standing by");
  if (room.kind === "power")
    return [
      { role: "MEP contractor", name: "Gulf MEP Services", detail: "500 kVA portable generator and changeover cabling", from: f.crew.base, eta: f.crew.eta, status: status(f.crew.eta) },
      { role: PEOPLE.facilities.title, name: PEOPLE.facilities.name, detail: "Central office access, power and cooling", eta: f.engineer.eta, status: status(f.engineer.eta), person: true },
    ];
  const list = [{ role: f.engineer.title ?? "Duty field engineer", name: f.engineer.name, detail: "QNBN field operations · site lead, confined space and traffic management", eta: f.engineer.eta, status: status(f.engineer.eta), person: true }];
  if (room.kind !== "dig") list.push({ role: "Splicing crew", name: f.crew.name, detail: `${f.splice.teams === 2 ? "Two ribbon fusion splicers" : "A ribbon fusion splicer"}, OTDR, splicing van and clean tent · crew lead ${PEOPLE.splicer.name}`, from: f.crew.base, eta: f.crew.eta, status: status(f.crew.eta), workOrder: f.refs.workOrder });
  if (room.kind === "cut") list.push({ role: "Spares", name: `${f.segment?.fibres ?? ""}-fibre cable drum and 2 joint closures`, detail: `From the ${f.store?.name ?? "CO store"}`, eta: null, status: done ? "Used" : o != null ? "On site" : d != null ? "With the crew" : "Reserved" });
  return list;
}

function roomMap(room, rep) {
  const f = room.facts;
  const active = room.status === "active";
  const lines = [];
  const points = [];
  const coords = [[room.lat, room.lon]];
  const seg = f.segmentId ? SEGMENT[f.segmentId] : null;
  if (seg) {
    lines.push({ id: seg.id, points: seg.points, tone: !active ? "ok" : room.kind === "cut" ? "cut" : room.kind === "dig" ? "risk" : "warn", label: seg.id });
    coords.push(...seg.points);
    for (const id of [seg.from, seg.to]) points.push({ id, lat: SITE[id].lat, lon: SITE[id].lon, kind: "site", tone: "info", label: SITE[id].name });
  }
  if (room.kind === "cut" && f.reroute?.points?.length > 1) {
    lines.push({ id: "reroute", points: f.reroute.points, tone: "reroute", label: `Diverse route · ${f.reroute.km} km` });
    coords.push(...f.reroute.points);
  }
  if (f.site) points.push({ id: f.site.id, lat: room.lat, lon: room.lon, kind: "site", tone: active ? "bad" : "ok", label: f.site.name, pulse: active });
  else points.push({ id: "break", lat: room.lat, lon: room.lon, kind: "fault", tone: active ? "bad" : "ok", label: room.kind === "cut" ? `Break · ${f.km} km` : room.kind === "water" ? (f.manhole?.manhole ?? "Closure") : `${KIND_LABEL[room.kind]} · ${f.km} km`, detail: f.manhole && room.kind !== "water" ? `${f.manhole.distanceM} m from ${f.manhole.manhole}` : null, pulse: active });
  if (f.manhole && room.kind !== "water") points.push({ id: f.manhole.closure, lat: f.manhole.lat, lon: f.manhole.lon, kind: "closure", tone: "warn", label: f.manhole.manhole, detail: `Splice closure ${f.manhole.closure} · ${f.manhole.distanceM} m from the break` });
  if (f.permit) points.push({ id: f.permit.id, lat: f.permit.lat, lon: f.permit.lon, kind: "permit", tone: "warn", label: f.permit.id, detail: f.permit.holder });
  const d = stageAt(room, "dispatched");
  if (active && d != null && stageAt(room, "onsite") == null && f.crew?.at) {
    const t = clamp((rep - d) / (f.crew.eta * MIN), 0, 1);
    points.push({ id: "crew", lat: f.crew.at[0] + (room.lat - f.crew.at[0]) * t, lon: f.crew.at[1] + (room.lon - f.crew.at[1]) * t, kind: "cell", tone: "ai", label: f.crew.name.replace(/^Gulf (FiberWorks|MEP Services)\s*/, "") || f.crew.name, detail: `On its way · ETA ${clockOf(d + f.crew.eta * MIN)}` });
    coords.push(f.crew.at);
  }
  const legend = [seg ? { tone: active && room.kind === "cut" ? "cut" : "focus", label: seg.id } : null, room.kind === "cut" && f.reroute ? { tone: "reroute", label: "Diverse route" } : null, { tone: "bad", label: room.kind === "power" ? "Site on batteries" : "Fault", kind: "fault" }, f.manhole && room.kind !== "water" ? { tone: "warn", label: "Manhole", kind: "closure" } : null, f.permit ? { tone: "warn", label: "Dig permit", kind: "permit" } : null].filter(Boolean);
  const caption = seg ? `${seg.fibres}-fibre ${seg.tier} cable · ${seg.lengthKm} km · ${f.road ?? f.region}` : f.site ? `${f.site.name} · ${f.region}` : f.region;
  return mapOf(`${room.target}: ${room.kind === "cut" ? "the break and the diverse route" : KIND_LABEL[room.kind].toLowerCase()}`, { bbox: frame(coords, { pad: 0.3, minKm: 3 }), lines, points, legend, open: seg ? `segment:${seg.id}` : f.site ? `site:${f.site.id}` : "network", caption });
}
function recount(impact) {
  for (const g of impact.groups) {
    g.down = g.circuits.filter((c) => c.state === "down").length;
    g.rerouted = g.circuits.filter((c) => c.state === "rerouted").length;
  }
  for (const c of impact.clients) {
    const mine = impact.circuits.filter((x) => x.client === c.client);
    c.down = mine.filter((x) => x.state === "down").length;
    c.rerouted = mine.filter((x) => x.state === "rerouted").length;
  }
  const count = (state) => impact.circuits.filter((c) => c.state === state).length;
  Object.assign(impact.totals, { down: count("down"), rerouted: count("rerouted"), restored: count("restored"), spliced: count("spliced"), wasDown: impact.circuits.filter((c) => c.wasDown).length, criticalDown: impact.circuits.filter((c) => c.state === "down" && c.criticality === "critical").length, mrcDownQar: impact.circuits.filter((c) => c.state === "down").reduce((s, c) => s + c.monthlyQar, 0) });
}

/** The war room as the console and the AI see it: stages and timers, impact, credits, splicing, crews, comms and the map. */
export function roomView(room, snapshot = {}, { now = Date.now(), tickets = [], evidence = null } = {}) {
  const rep = repNow(room, now);
  const plan = planFor(room.kind, room.facts);
  const proj = project(room, rep);
  const incident = (snapshot.incidents ?? []).find((i) => i.id === room.twinId) ?? { id: room.id, kind: room.kind, target: room.target, at: room.openedAt, lat: room.lat, lon: room.lon, km: room.km, status: room.status === "active" ? "active" : "resolved" };
  const impact = incidentImpact(room.status === "active" ? incident : { ...incident, status: "resolved" }, snapshot, room);
  const splice = spliceView(room, rep, proj);
  if (splice && room.kind === "cut" && room.status === "active") {
    for (const g of splice.groups)
      for (const c of g.circuits) {
        if (!c.doneAt) continue;
        const row = impact.circuits.find((x) => x.id === c.id);
        if (row?.state === "down") Object.assign(row, { state: "restored", backup: `Back in service: its fibres spliced at ${clockOf(c.doneAt)}` });
        else if (row?.state === "rerouted") Object.assign(row, { state: "spliced", backup: `Primary path spliced at ${clockOf(c.doneAt)}: on its diverse route until the revert` });
      }
  }
  recount(impact);
  const times = circuitTimes(room, splice, proj);
  const credits = roomCredits(room, rep, times);
  for (const row of impact.circuits) {
    const t = times[row.id];
    const credit = credits.circuits.find((x) => x.id === row.id);
    Object.assign(row, { backAt: iso(t?.restoredAt != null && t.restoredAt <= rep ? t.restoredAt : null), projectedAt: iso(t?.projectedAt ?? null), creditNow: credit?.now.amount ?? 0, creditAtEta: credit?.atEta.amount ?? 0, dueAt: credit?.dueAt ?? null });
  }
  const ticketOf = (clientId) => tickets.find((t) => t.client === clientId)?.id ?? null;
  for (const c of impact.clients) c.ticket = c.id ? ticketOf(c.id) : null;
  const stages = stageRows(room, plan, proj, rep);
  // P1's 4-hour target is for the service: the circuits that went down are back as their fibres are spliced, before the
  // whole cable is repaired and tested.
  const restoredRow = room.kind === "cut" ? stages.find((s) => s.key === "restored") : null;
  if (restoredRow?.dueAt) {
    const back = (room.downIds ?? []).map((id) => times[id]?.restoredAt ?? null);
    const serviceAt = !back.length ? toMs(room.openedAt) : back.every((x) => x != null && x <= rep) ? Math.max(...back) : null;
    const dueAt = toMs(restoredRow.dueAt);
    Object.assign(restoredRow, { serviceAt: iso(serviceAt), dueMet: serviceAt != null ? serviceAt <= dueAt : rep > dueAt ? false : null });
  }
  const current = stages.find((s) => s.state === "current") ?? null;
  const eta = room.status === "active" ? (proj.restored?.end ?? null) : toMs(room.restoredAt);
  const ended = room.status === "active" ? rep : (toMs(room.restoredAt) ?? rep);
  const f = room.facts;
  const peak = { cellsOffAir: Math.max(room.peak?.cellsOffAir ?? 0, impact.cells.offAir), cellsRerouted: Math.max(room.peak?.cellsRerouted ?? 0, impact.cells.rerouted), cellsBattery: Math.max(room.peak?.cellsBattery ?? 0, impact.cells.battery), homes: Math.max(room.peak?.homes ?? 0, impact.homes) };
  return {
    id: room.id,
    twinId: room.twinId,
    mi: room.mi,
    source: room.source,
    kind: room.kind,
    label: room.label,
    severity: room.severity,
    title: room.title,
    target: room.target,
    segmentId: room.segmentId,
    status: room.status,
    segment: f.segment,
    site: f.site,
    closure: f.closure,
    km: f.km,
    lat: room.lat,
    lon: room.lon,
    road: f.road,
    region: f.region,
    openedAt: room.openedAt,
    restoredAt: room.restoredAt,
    closedAt: room.closedAt,
    clock: { ...room.clock, serverNow: now, repNow: rep, accelerated: room.clock.speed > 1.01 },
    elapsedMin: round((ended - toMs(room.openedAt)) / MIN, 1),
    eta: iso(eta),
    etaInMin: room.status === "active" && eta != null ? round((eta - rep) / MIN, 1) : null,
    stage: current ? { key: current.key, label: current.label, index: stages.indexOf(current) + 1, total: stages.length } : null,
    stages,
    impact,
    peak,
    national: Boolean(room.summary?.national),
    credits,
    splicing: splice,
    crews: crewsOf(room, rep),
    facts: { manhole: f.manhole, permit: f.permit, contractor: f.contractor, unauthorised: f.unauthorised, refs: f.refs, engineer: ownerOut(f.engineer), crew: f.crew, store: f.store, trenchM: f.trenchM, accuracyM: room.locate?.accuracyM ?? f.accuracyM, reroute: f.reroute ? { segments: f.reroute.segments, km: f.reroute.km } : null, runbook: f.runbook, spendQar: f.spendQar, night: f.night, loss: f.loss },
    locate: room.locate,
    comms: { updates: room.comms.updates, nextUpdateAt: room.comms.nextUpdateAt, everyMin: SEVERITY[room.kind] === "P1" ? UPDATE_EVERY_MIN : 60, needed: notifies(room), overdue: room.status === "active" && room.comms.nextUpdateAt != null && toMs(room.comms.nextUpdateAt) < rep, cra: room.comms.cra },
    a2a: room.a2a,
    events: [...room.events].sort((a, b) => toMs(a.at) - toMs(b.at) || a.n - b.n).slice(-80),
    autopilot: { on: Boolean(room.autopilot?.on), since: room.autopilot?.since ?? null, by: room.autopilot?.by ?? null, speed: room.clock.speed, completedAt: room.autopilot?.completedAt ?? null },
    mission: room.missionId ? { id: room.missionId, alarmId: room.alarmId } : null,
    escalations: room.escalations,
    rfo: room.rfo,
    claim: room.claim ? { id: room.claim.id, status: room.claim.status, raisedAt: room.claim.raisedAt, claimQar: room.claim.claimQar, contractor: room.claim.contractor, permit: room.claim.permit } : null,
    evidence: evidence ? { alarms: evidence.alarms ?? null, otdr: evidence.trace ? true : false } : null,
    map: roomMap(room, rep),
    links: { rfo: `/api/noc/warroom/${encodeURIComponent(room.id)}/rfo`, claim: room.kind === "cut" ? `/api/noc/warroom/${encodeURIComponent(room.id)}/claim` : null },
  };
}

/** What happened at a stage, in the words of who did it. */
function narrate(room, key, at) {
  const f = room.facts;
  const s = room.summary ?? {};
  const ref = room.mi ?? room.id;
  const seg = f.segment;
  const from = seg?.fromName ?? f.site?.name ?? "";
  const to = seg?.toName ?? "";
  const road = f.road ? ` on ${f.road}` : "";
  const mh = f.manhole;
  const km = room.locate?.routeKm ?? f.km;
  const acc = room.locate?.accuracyM ?? f.accuracyM;
  const elapsed = lasted((at - toMs(room.openedAt)) / MIN);
  const crew = partnerOf(f.crew?.name ?? "Gulf FiberWorks", "Gulf FiberWorks");
  const eng = f.engineer;
  const P = PEOPLE;
  const rfo = [{ who: P.rania, tone: "ok", text: `${reportOf(room.kind).name} ${f.refs.rfo} sent to ${plural(s.clients ?? 0, "client")}, signed off by ${P.manager.name}.` }];
  if (room.kind === "cut")
    return (
      {
        detected: [{ who: systemOf("Remote fibre test system (RFTS)"), tone: "bad", text: `Loss of signal on ${seg.id} (${from} → ${to}), ${seg.fibres} fibres. OTDR break at ${f.km} km from ${from}: ${plural(s.down ?? 0, "circuit")} down, ${s.rerouted ?? 0} moved to their diverse route, ${plural(s.clients ?? 0, "client")} affected.` }],
        acknowledged: [{ who: P.manager, tone: "bad", text: `Acknowledged and declared major incident ${ref} (P1): ${plural(s.down ?? 0, "circuit")} down${s.criticalDown ? ` (${s.criticalDown} critical)` : ""}, ${s.rerouted ?? 0} on their diverse route, ${plural(s.clients ?? 0, "client")}. First notice to every client now, then updates every 30 minutes.` }],
        located: [
          { who: P.yousef, tone: "info", text: `Break at ${km} km from ${from} (±${acc} m)${mh ? `, ${mh.distanceM} m from manhole ${mh.manhole} (closure ${mh.closure}) towards ${mh.towards}` : ""}${road}.` },
          { who: P.aya, tone: "warn", text: f.permit ? `Dig permit ${f.permit.id} (${f.permit.holder}) is ${f.permit.distanceM} m from the break: third-party excavation by ${f.contractor} is the likely cause.` : "No dig permit on file within 1 km of the break: unauthorised excavation suspected. Basel is checking with Ashghal." },
          ...(s.rerouted ? [{ who: P.yousef, tone: "ok", text: `Protection confirmed: ${plural(s.rerouted, "circuit")} on their diverse route${f.reroute?.km ? ` (${f.reroute.km} km via ${f.reroute.segments.join(" → ")})` : ""}.` }] : []),
        ],
        dispatched: [
          { who: P.karim, tone: "info", text: `${eng.name} (${eng.title}) and ${f.crew.name} from ${f.crew.base} dispatched to ${mh?.manhole ?? `km ${f.km}`}: work order ${f.refs.workOrder}, crew ETA ${f.crew.eta} min.` },
          { who: P.ziad, tone: "info", text: `A ${seg.fibres}-fibre cable drum and two joint closures from the ${f.store?.name ?? "CO store"}; purchase order ${f.refs.purchaseOrder} for ${qar(f.spendQar)} approved by ${P.manager.name} (emergency spend, within her QAR 100,000 limit).` },
        ],
        permit: [{ who: P.basel, tone: "ok", channel: "a2a", text: `Ashghal Permits Agent (A2A) approved emergency excavation permit ${f.refs.emergencyPermit} for ${f.trenchM} m at ${f.km} km${road}${f.refs.stopWork ? `; stop-work notice ${f.refs.stopWork} issued to ${f.contractor}${f.permit ? ` under ${f.permit.id}` : ""}` : ""}.` }],
        onsite: [{ who: eng, tone: "info", text: `On site with ${f.crew.name}: traffic management in place, confined-space permit and gas test for ${mh?.manhole ?? "the manhole"}. ${f.permit ? `The excavator of ${f.contractor} was at the break (permit ${f.permit.id}): works stopped` : `An excavator from ${f.contractor} was working without a permit: works stopped, Ashghal and the police told`}; photos and the GPS position recorded for cost recovery.` }],
        excavated: [{ who: crew, tone: "info", text: `Trench open: ${f.trenchM} m long, 1.2 m deep. The ${seg.fibres}-fibre cable is severed in the duct; ${f.splice.teams === 2 ? "two splicing teams are" : "the splicing team is"} setting up the clean tent and the emergency joint closures.` }],
        splicing: [{ who: crew, tone: "ok", text: `All ${f.splice.total} fibres spliced (${f.splice.splices} splices at two joints, average loss ${f.loss.avg} dB).` }],
        tested: [{ who: P.yousef, tone: "ok", text: `Bidirectional OTDR at 1310 and 1550 nm on all ${f.splice.total} fibres: maximum splice loss ${f.loss.max} dB, every fibre within its link budget; the RFTS baseline is updated.` }],
        restored: [{ who: P.yousef, tone: "ok", text: `${seg.id} repaired and tested ${elapsed} after detection: ${[room.downIds.length ? `the ${plural(room.downIds.length, "circuit")} that ${room.downIds.length === 1 ? "was" : "were"} down came back as ${room.downIds.length === 1 ? "its" : "their"} fibres were spliced, the most critical first` : null, room.reroutedIds.length ? `${plural(room.reroutedIds.length, "circuit")} reverted from ${room.reroutedIds.length === 1 ? "its" : "their"} diverse route to the primary path` : null].filter(Boolean).join("; ") || `all ${seg.fibres} fibres are back`}. Live Operations and QNBN's trouble tickets are closed.` }],
        rfo,
      }[key] ?? []
    );
  if (room.kind === "power")
    return (
      {
        detected: [{ who: systemOf("NMS · power and environment"), tone: "bad", text: `Mains failure at ${f.site?.name}: the standby generator did not start and the site is on batteries (96%, about 3 hours).` }],
        acknowledged: [{ who: P.manager, tone: "bad", text: `Acknowledged and declared major incident ${ref} (P1): ${f.site?.name} on batteries, ${plural(s.circuits ?? 0, "circuit")} and ${plural(s.cellsBattery ?? 0, "5G site")} depend on it.` }],
        located: [{ who: P.aya, tone: "warn", text: `Batteries falling about 1% every 3 minutes and the hall warming: about 2 h 40 min of autonomy. ${plural(s.circuits ?? 0, "circuit")} run through ${f.site?.id}; nothing is down yet.` }],
        dispatched: [{ who: P.karim, tone: "info", text: `Gulf MEP Services dispatched with a 500 kVA portable generator, ETA ${f.crew.eta} min; ${P.facilities.name} on his way; Kahramaa asked when the mains are back.` }],
        onsite: [{ who: P.facilities, tone: "info", text: "On site: the standby generator failed on a fuel-solenoid fault; the portable generator is being positioned and cabled to the changeover panel." }],
        generator: [{ who: partnerOf("Gulf MEP Services"), tone: "ok", text: "Portable generator on load: the site is off its batteries and recharging." }],
        restored: [{ who: P.yousef, tone: "ok", text: `Kahramaa restored the mains ${elapsed} after the failure; the standby generator is repaired and tested on load.` }],
        rfo,
      }[key] ?? []
    );
  if (room.kind === "dig")
    return (
      {
        detected: [{ who: systemOf("DAS · distributed acoustic sensing"), tone: "warn", text: `Mechanical excavation 3 m from ${seg.id} at ${f.km} km${road}. ${f.permit ? `Dig permit ${f.permit.id} (${f.permit.holder}) is active here.` : "No dig permit on file within 50 m."}` }],
        acknowledged: [{ who: P.manager, tone: "warn", text: `Acknowledged (P2): ${plural(s.circuits ?? 0, "circuit")} ride on ${seg.id}${s.atRisk ? `, ${s.atRisk} of them with no diverse route` : ""}.` }],
        located: [{ who: P.aya, tone: "warn", text: `DAS hotspot at ${f.km} km${mh ? `, near ${mh.manhole}` : ""}: the excavator is about 3 m from the duct and working towards it.` }],
        stopped: [{ who: P.basel, tone: "ok", channel: "a2a", text: `Ashghal Permits Agent (A2A) issued stop-work notice ${f.refs.stopWork} to ${f.contractor}${f.permit ? ` under ${f.permit.id}` : ""}: the excavator has stopped and DAS is quiet.` }],
        dispatched: [{ who: P.karim, tone: "info", text: `${eng.name} dispatched to watch and protect the duct, ETA ${eng.eta} min.` }],
        onsite: [{ who: eng, tone: "info", text: "On site: the duct is 0.9 m from the edge of the excavation and undamaged; photos and the GPS position recorded." }],
        protected: [{ who: eng, tone: "ok", text: `Duct located by hand-dug trial holes and marked with posts and tape for 50 m; ${f.contractor} briefed on QNBN's route drawings and the permit conditions.` }],
        restored: [{ who: P.yousef, tone: "ok", text: "Cleared: DAS is back to background. Works may resume under QNBN supervision." }],
        rfo,
      }[key] ?? []
    );
  if (room.kind === "water")
    return (
      {
        detected: [{ who: systemOf("IoT · splice closure sensors"), tone: "warn", text: `Humidity 88% and rising in splice closure ${f.closure?.id ?? mh?.closure} (${mh?.manhole ?? ""}) after rain; an OTDR step of 1.9 dB is growing at the closure.` }],
        acknowledged: [{ who: P.manager, tone: "warn", text: `Acknowledged (P3): ${plural(s.circuits ?? 0, "circuit")} pass through the closure.` }],
        located: [{ who: P.aya, tone: "warn", text: `Water ingress at ${mh?.closure} (${mh?.manhole}, ${seg?.id} at ${f.km} km): reseal before the fibres fail.` }],
        dispatched: [{ who: P.karim, tone: "info", text: `${f.crew.name} dispatched with a pump and a closure kit, ETA ${f.crew.eta} min.` }],
        onsite: [{ who: eng, tone: "info", text: `On site at ${mh?.manhole}: chamber pumped out; the closure's seal failed at the cable entry.` }],
        resealed: [{ who: crew, tone: "ok", text: `Closure dried and resealed with a new cable-entry seal; ${f.splice.total} wet splices replaced.` }],
        tested: [{ who: P.yousef, tone: "ok", text: `OTDR at 1310 and 1550 nm: the step at ${mh?.closure} is gone (maximum splice loss ${f.loss.max} dB).` }],
        restored: [{ who: P.yousef, tone: "ok", text: "Closure dry and sealed; loss back to its baseline." }],
        rfo,
      }[key] ?? []
    );
  return (
    {
      detected: [{ who: systemOf("RFTS · OTDR trend"), tone: "warn", text: `Loss on ${seg?.id} up 2.8 dB at ${f.km} km in 6 hours and still rising: a stressed splice or a crushed duct.` }],
      acknowledged: [{ who: P.manager, tone: "warn", text: `Acknowledged (P2): ${plural(s.circuits ?? 0, "circuit")} ride on ${seg?.id}; an urgent preventive repair, no notice needed.` }],
      located: [{ who: P.yousef, tone: "info", text: `Degradation at ${km} km${mh ? `, at splice closure ${mh.closure} (${mh.manhole})` : ""}.` }],
      dispatched: [{ who: P.karim, tone: "info", text: `${f.crew.name} dispatched for an urgent re-splice, ETA ${f.crew.eta} min.` }],
      onsite: [{ who: eng, tone: "info", text: `On site at ${mh?.manhole ?? "the closure"}: closure re-entered; one tube of ${f.splice.total} fibres has a tight bend at the splice tray.` }],
      splicing: [{ who: crew, tone: "ok", text: `${f.splice.total} fibres re-spliced in a new tray.` }],
      tested: [{ who: P.yousef, tone: "ok", text: `OTDR at 1310 and 1550 nm: maximum splice loss ${f.loss.max} dB.` }],
      restored: [{ who: P.yousef, tone: "ok", text: "Loss back to the commissioning baseline; the RFTS trend is flat." }],
      rfo,
    }[key] ?? []
  );
}
function groupEvent(room, g) {
  const total = room.facts.splice.total;
  const downs = g.circuits.filter((c) => c.down).map((c) => c.id);
  const others = g.circuits.filter((c) => !c.down).map((c) => c.id);
  const detail = [downs.length ? `${andList(downs)} back in service` : null, others.length ? `${andList(others)} ready to revert to ${others.length === 1 ? "its" : "their"} primary path` : null].filter(Boolean).join("; ");
  return { who: partnerOf(room.facts.crew.name, "Gulf FiberWorks"), tone: "ok", text: `${g.label} spliced (${g.to} of ${total} fibres)${detail ? `: ${detail}` : ""}.` };
}
const andList = (items) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
// ---------- what the clients and the regulator are told ----------
const STATE_PHRASE = { down: "down", rerouted: "on its diverse route (no outage)", spliced: "fibres spliced; on its diverse route until the revert", restored: "back in service", reverted: "back on its primary route", "at-risk": "at risk (no diverse route)", protected: "protected (diverse route ready)", up: "up" };
// What is happening while each stage is under way (the first stage not yet done), per kind of incident.
const NOW_TEXT = {
  cut: {
    acknowledged: "Fault detected; the NOC is declaring the incident.",
    located: "Locating the break with OTDR against the route records.",
    dispatched: "Fault located; dispatching the duty engineer and the splicing crew.",
    permit: "Crews on their way; emergency excavation permit requested from Ashghal.",
    onsite: "Permit approved; crews arriving at the break.",
    excavated: "Crews on site; excavating to the duct.",
    splicing: "Cable exposed; splicing being set up.",
    tested: "All fibres spliced; testing them with OTDR.",
    restored: "Tests passed; reverting the protected circuits to their primary path.",
  },
  power: {
    acknowledged: "Mains failed and the standby generator did not start; the site is on batteries.",
    located: "Assessing the battery autonomy and the services through the site.",
    dispatched: "Dispatching the power contractor with a portable generator.",
    onsite: "Contractor on the way with a portable generator; the batteries are holding.",
    generator: "Contractor on site; connecting the portable generator.",
    restored: "Portable generator on load; Kahramaa is restoring the mains.",
  },
  dig: {
    acknowledged: "Excavation detected next to the cable; no service affected.",
    located: "Locating the excavator with distributed acoustic sensing.",
    stopped: "Stopping the works through Ashghal.",
    dispatched: "Works stopped; dispatching an engineer to protect the duct.",
    onsite: "Engineer on the way to the works.",
    protected: "Locating, marking and protecting the duct.",
    restored: "Duct protected; watching the works.",
  },
  water: {
    acknowledged: "Water detected in a splice closure; no service affected yet.",
    located: "Locating the closure.",
    dispatched: "Dispatching a splicing crew to reseal the closure.",
    onsite: "Crew on the way to the manhole.",
    resealed: "Pumping out and resealing the closure.",
    tested: "Closure resealed; testing the fibres with OTDR.",
    restored: "Tests passed; closing the incident.",
  },
  degrade: {
    acknowledged: "Loss rising on the cable; no service affected yet.",
    located: "Locating the stressed splice with OTDR.",
    dispatched: "Dispatching a splicing crew for an urgent re-splice.",
    onsite: "Crew on the way to the closure.",
    splicing: "Re-splicing the affected fibres.",
    tested: "Re-spliced; testing with OTDR.",
    restored: "Tests passed; loss back to the baseline.",
  },
};
/** The facts every client hears the same way: what happened, where and when. */
export function whatHappened(view) {
  const f = view.facts ?? {};
  const seg = view.segment;
  if (view.kind === "cut") return `${f.permit ? "Third-party excavation" : f.unauthorised ? "Excavation without a permit" : "A fibre cut"} cut QNBN's ${seg.fibres}-fibre ${seg.tier} cable ${seg.id} (${seg.fromName} → ${seg.toName}) ${view.km} km from ${seg.fromName}${f.manhole ? `, near manhole ${f.manhole.manhole}` : ""}${view.road ? ` on ${view.road}` : ""}, at ${clockOf(view.openedAt)}.`;
  if (view.kind === "power") return `${view.site?.name ?? "A central office"} lost its mains at ${clockOf(view.openedAt)} and its standby generator did not start: the site ran on batteries.`;
  if (view.kind === "dig") return `Excavation was detected 3 m from QNBN's cable ${seg?.id} at ${view.km} km at ${clockOf(view.openedAt)}; the works were stopped before any damage.`;
  if (view.kind === "water") return `Water entered splice closure ${view.closure?.id ?? ""} on QNBN's cable ${seg?.id} after rain (detected at ${clockOf(view.openedAt)}).`;
  return `Loss on QNBN's cable ${seg?.id} began rising at ${view.km} km at ${clockOf(view.openedAt)}: a stressed splice.`;
}
/** Where the restoration stands, in one line. */
export function statusLine(view) {
  if (view.status !== "active") return view.kind === "cut" ? `Cable repaired and tested at ${clockOf(view.restoredAt)}, ${lasted(view.elapsedMin)} after detection; every circuit is back on its primary path.` : view.kind === "dig" ? `Cleared at ${clockOf(view.restoredAt)}: the duct is protected and the works continue under QNBN's supervision.` : `Restored at ${clockOf(view.restoredAt)}, ${lasted(view.elapsedMin)} after detection.`;
  const sp = view.splicing;
  if (sp?.startedAt && !sp.doneAt && sp.done > 0) return view.kind === "cut" ? `Splicing: ${sp.done} of ${sp.total} fibres done, life-safety and critical circuits first.` : `Re-splicing: ${sp.done} of ${sp.total} fibres done.`;
  return (NOW_TEXT[view.kind] ?? NOW_TEXT.cut)[view.stage?.key] ?? `${view.stage?.label ?? "In progress"}.`;
}
// What the emails say (Admin › Messages); their facts rows and lists stay as the incident has them.
const signers = () => ({ manager: PEOPLE.manager.name, managerTitle: PEOPLE.manager.title, regulatory: PEOPLE.regulatory.name, regulatoryTitle: PEOPLE.regulatory.title });
const INCIDENT_VARS = {
  firstName: ["The client contact's first name (“Hello” when there is none)", "Khalid"],
  client: ["The client", "Vodafone Qatar"],
  ref: ["The major incident's reference", "MI-26-0042"],
  n: ["The update's number (the first notice is 1)", "3"],
  title: ["The incident", "Fibre cut on LUS-WB-02 at 7.05 km"],
  sender: ["Who sends it: the communications agent", "Rania"],
  senderTitle: ["Their title", "Major Incident Communications Agent"],
  manager: ["The duty NOC manager", "Dr. Mariam Al-Sulaiti"],
  managerTitle: ["The duty NOC manager's title", "Duty NOC Manager"],
};
const TICKET_VARS = { ticket: ["The client's trouble ticket", "TT-26-1042"] };
const OPENING_VARS = { ...INCIDENT_VARS, ...TICKET_VARS, ticketNote: ["The trouble ticket mention below, when the client has a ticket (nothing otherwise)", " (your trouble ticket TT-26-1042)"] };
const SAME_FACTS = "Every affected client receives the same facts at the same time.";
export const incidentMessages = defineMessages({
  id: "messages.incident",
  title: "Major incident: notices to clients",
  description: "The emails each affected client gets from the war room: the first notice, the updates and the restoration notice, the same facts to each. What happened, where the restoration stands, the next update and the client's services are listed after the opening.",
  editions: ["telecom"],
  fields: [
    ...templates({ ...INCIDENT_VARS, heading: ["The heading below: the notice's, the update's or the restoration's", "Major incident update 3"] }, [{ key: "subject", label: "Subject", required: true, max: 300, default: "[{{ref}}] {{heading}}: {{title}}" }]),
    ...templates(INCIDENT_VARS, [{ key: "firstHeading", label: "First notice: heading", required: true, max: 200, default: "Major incident notice" }]),
    ...templates(OPENING_VARS, [{ key: "firstIntro", label: "First notice: opening", required: true, max: 1500, default: `{{firstName}}, QNBN has declared major incident {{ref}}, which affects your services{{ticketNote}}. ${SAME_FACTS}` }]),
    ...templates(INCIDENT_VARS, [{ key: "updateHeading", label: "Update: heading", required: true, max: 200, default: "Major incident update {{n}}" }]),
    ...templates(OPENING_VARS, [{ key: "updateIntro", label: "Update: opening", required: true, max: 1500, default: `{{firstName}}, this is QNBN's update {{n}} on major incident {{ref}}{{ticketNote}}. ${SAME_FACTS}` }]),
    ...templates(INCIDENT_VARS, [{ key: "finalHeading", label: "Restored: heading", required: true, max: 200, default: "Service restored" }]),
    ...templates(OPENING_VARS, [{ key: "finalIntro", label: "Restored: opening", required: true, max: 1500, default: `{{firstName}}, QNBN has restored the services affected by major incident {{ref}}{{ticketNote}}. ${SAME_FACTS}` }]),
    ...templates({ ...INCIDENT_VARS, ...TICKET_VARS }, [{ key: "ticketNote", label: "Trouble ticket mention", help: "Put where an opening has {{ticketNote}}, when the client has a trouble ticket", max: 200, default: "(your trouble ticket {{ticket}})" }]),
    ...templates(INCIDENT_VARS, [
      { key: "downTitle", label: "Some services down: title", max: 200, default: "Some of your services are down" },
      { key: "downText", label: "Some services down", default: "The splicing crew restores life-safety and critical government circuits first, then mobile backhaul, then enterprise circuits." },
      { key: "reroutedTitle", label: "On the diverse route: title", max: 200, default: "Your services are on their diverse route" },
      { key: "reroutedText", label: "On the diverse route", default: "No outage on your side; resilience is reduced until the repair is complete." },
      { key: "restoredTitle", label: "Restored: title", max: 200, default: "Your services are back" },
      { key: "restoredText", label: "Restored", default: "Please tell the service desk if anything is not back to normal." },
      { key: "signOff", label: "Sign-off", default: "{{sender}}, {{senderTitle}}, for QNBN's Network Operations Centre (duty NOC manager {{manager}}). Service desk 800 7626 (24/7) · TT web portal." },
    ]),
  ],
});

const REGULATOR_VARS = {
  firstName: ["The regulator's contact, first name (“Hello” when there is none)", "Hessa"],
  ref: ["The major incident's reference", "MI-26-0042"],
  n: ["The update's number (the notification is 1)", "2"],
  title: ["The incident", "Fibre cut on LUS-WB-02 at 7.05 km"],
  label: ["What kind of incident", "Fibre cut"],
  severity: ["Its priority", "P1"],
  reference: ["The CRA's reference", "CRA-26-0042"],
  sender: ["Who sends it: the regulatory agent", "Amira"],
  senderTitle: ["Their title", "SLA & Regulatory Agent"],
  regulatory: ["QNBN's regulatory affairs manager", "Hessa Al-Kubaisi"],
  regulatoryTitle: ["Their title", "Regulatory Affairs Manager"],
  manager: ["The duty NOC manager", "Dr. Mariam Al-Sulaiti"],
  managerTitle: ["The duty NOC manager's title", "Duty NOC Manager"],
};
export const regulatorMessages = defineMessages({
  id: "messages.regulator",
  title: "Major incident: the regulator's notification",
  description: "What the CRA is told when a major incident touches government circuits or has national impact: the notification and its updates by email (the incident's facts are listed after the opening), and the same notice to the CRA's reporting agent.",
  editions: ["telecom"],
  fields: [
    ...templates({ ...REGULATOR_VARS, heading: ["The heading below: the notification's or the update's", "Major incident notification"] }, [{ key: "subject", label: "Subject", required: true, max: 300, default: "{{heading}}: QNBN {{ref}} · {{title}}" }]),
    ...templates(REGULATOR_VARS, [
      { key: "firstHeading", label: "Notification: heading", required: true, max: 200, default: "Major incident notification" },
      { key: "firstIntro", label: "Notification: opening", required: true, max: 1500, default: "{{firstName}}, QNBN notifies the CRA of a major incident on its passive fibre network, as its licence requires." },
      { key: "updateHeading", label: "Update: heading", required: true, max: 200, default: "Major incident update {{n}}" },
      { key: "updateIntro", label: "Update: opening", required: true, max: 1500, default: "{{firstName}}, this is QNBN's update {{n}} on major incident {{ref}}." },
      { key: "subheading", label: "Under the heading", max: 200, default: "{{ref}} · {{label}} · {{severity}}" },
      { key: "signOff", label: "Sign-off", default: "{{sender}}, {{senderTitle}}, on behalf of {{regulatory}}, {{regulatoryTitle}}, QNBN." },
    ]),
    ...templates(
      {
        ref: REGULATOR_VARS.ref,
        title: REGULATOR_VARS.title,
        whatHappened: ["What happened, where and when", "Third-party excavation cut QNBN's 288-fibre trunk cable LUS-WB-02 (Lusail CO → West Bay CO) 7.05 km from Lusail CO, at 15:24."],
        status: ["Where the restoration stands", "Splicing: 96 of 288 fibres done, life-safety and critical circuits first."],
        down: ["How many services are down", "1"],
        rerouted: ["How many are on their diverse route", "2"],
        clients: ["How many clients are affected", "2"],
      },
      [{ key: "partner", label: "To the CRA's reporting agent", help: "The notice sent to the CRA's reporting system, agent to agent", required: true, default: "Major incident notification from QNBN, {{ref}}: {{whatHappened}} {{status}} {{down}} services down, {{rerouted}} on their diverse route." }],
    ),
  ],
});

const RFO_VARS = {
  firstName: ["The client contact's first name (“Hello” when there is none)", "Khalid"],
  client: ["The client", "Vodafone Qatar"],
  ref: ["The major incident's reference", "MI-26-0042"],
  number: ["The report's number", "RFO-26-0042"],
  title: ["The incident", "Fibre cut on LUS-WB-02"],
  label: ["What kind of incident", "Fibre cut"],
  approver: ["Who signed the report off", "Dr. Mariam Al-Sulaiti"],
  approverTitle: ["Their title", "Duty NOC Manager"],
  sender: ["Who sends it: the communications agent", "Rania"],
  senderTitle: ["Their title", "Major Incident Communications Agent"],
};
export const rfoMessages = defineMessages({
  id: "messages.rfo",
  title: "Major incident: the reason-for-outage report",
  description: "The email that sends each affected client its reason-for-outage report: the incident, the root cause, its own outage and service credits and what QNBN does so it does not happen again are listed after the opening.",
  editions: ["telecom"],
  fields: [
    ...templates(RFO_VARS, [
      { key: "subject", label: "Subject", required: true, max: 300, default: "[{{ref}}] Reason for outage {{number}}: {{title}}" },
      { key: "heading", label: "Heading", required: true, max: 200, default: "Reason-for-outage report" },
      { key: "subheading", label: "Under the heading", max: 200, default: "{{number}} · {{ref}}" },
      { key: "intro", label: "Opening", required: true, max: 1500, default: "{{firstName}}, here is QNBN's reason-for-outage report on major incident {{ref}}, signed off by {{approver}}, {{approverTitle}}." },
    ]),
    ...templates({ ...RFO_VARS, link: ["The client's own report in the console", "https://console.example/api/noc/warroom/WR-LUSWB02-1/rfo?client=ACC-VODAFONE"] }, [{ key: "link", label: "The full report", help: "When the report can be opened online", default: "The full report, with the timeline, the OTDR trace and your circuits: {{link}}" }]),
    ...templates(RFO_VARS, [{ key: "signOff", label: "Sign-off", default: "{{sender}}, {{senderTitle}}, for QNBN's Network Operations Centre." }]),
  ],
});

const ASHGHAL_VARS = {
  cable: ["The cable", "LUS-WB-02"],
  km: ["Where on the cable, in km", "7.05"],
  road: ["The road the cable runs along there, “ (Lusail Expressway)” (nothing when there is none)", " (Lusail Expressway)"],
  manhole: ["The manhole nearest the spot (“our manhole” when none is known)", "MH-LUS-118"],
};
const EXCAVATION_VARS = { ...ASHGHAL_VARS, fibres: ["How many fibres the cable has", "288"], trench: ["How many metres the crew must excavate", "8"] };
const DIG_PERMIT_VARS = { permit: ["The dig permit on file there", "DP-26-4644"], holder: ["Who holds it", "Lusail Infra Contractors"] };
export const ashghalMessages = defineMessages({
  id: "messages.ashghal",
  title: "Major incident: the requests to Ashghal",
  description: "What the war room asks Ashghal's permits agent, agent to agent: an emergency excavation permit to repair a cut cable, or a stop-work notice when someone digs next to one. Each has its words for when a dig permit is on file there and for when none is.",
  editions: ["telecom"],
  fields: [
    ...templates({ ...EXCAVATION_VARS, ...DIG_PERMIT_VARS }, [
      { key: "excavation", label: "Cable cut: emergency excavation permit", help: "When a dig permit is on file at the break", required: true, max: 1500, default: "Emergency excavation permit request from QNBN: a fibre cut on our {{fibres}}-fibre cable {{cable}} at {{km}} km{{road}}, near {{manhole}}. We need to excavate about {{trench}} m, with traffic management on the lane, to repair it now. Your permit {{permit}} ({{holder}}) is active at the break: please issue a stop-work notice to the contractor." },
    ]),
    ...templates(EXCAVATION_VARS, [
      { key: "excavationNoPermit", label: "Cable cut: emergency excavation permit, no dig permit on file", help: "When no dig permit is on file at the break", required: true, max: 1500, default: "Emergency excavation permit request from QNBN: a fibre cut on our {{fibres}}-fibre cable {{cable}} at {{km}} km{{road}}, near {{manhole}}. We need to excavate about {{trench}} m, with traffic management on the lane, to repair it now. No dig permit is on file at the break." },
    ]),
    ...templates({ ...ASHGHAL_VARS, ...DIG_PERMIT_VARS }, [
      { key: "stopWork", label: "Digging next to a cable: stop-work notice", help: "When a dig permit is on file there", required: true, max: 1500, default: "Stop-work request from QNBN: an excavator is digging 3 m from our fibre cable {{cable}} at {{km}} km{{road}}, near {{manhole}}. Your permit {{permit}} ({{holder}}) is active there. Please issue a stop-work notice to the contractor now." },
    ]),
    ...templates(ASHGHAL_VARS, [
      { key: "stopWorkNoPermit", label: "Digging next to a cable: stop-work notice, no dig permit on file", help: "When no dig permit is on file there", required: true, max: 1500, default: "Stop-work request from QNBN: an excavator is digging 3 m from our fibre cable {{cable}} at {{km}} km{{road}}, near {{manhole}}. No dig permit is on file there. Please issue a stop-work notice to the contractor now." },
    ]),
  ],
});

/** The notice, an update or the restoration notice to one affected client. */
export function updateEmail(view, client, { n, final, to, nextAt }) {
  const t = incidentMessages.get();
  const mine = view.impact.circuits.filter((c) => c.client === client.client);
  const ref = view.mi ?? view.id;
  const down = mine.some((c) => c.state === "down");
  const base = { firstName: firstName(to.name), client: client.client, ref, n, title: view.title, sender: PEOPLE.rania.name, senderTitle: PEOPLE.rania.title, ...signers() };
  const heading = line(final ? t.finalHeading : n === 1 ? t.firstHeading : t.updateHeading, base);
  const note = client.ticket ? line(t.ticketNote, { ...base, ticket: client.ticket }) : "";
  const vars = { ...base, heading, ticket: client.ticket ?? "", ticketNote: note ? ` ${note}` : "" };
  const [calloutTitle, calloutText] = final ? [t.restoredTitle, t.restoredText] : down ? [t.downTitle, t.downText] : [t.reroutedTitle, t.reroutedText];
  const callout = { title: line(calloutTitle, vars), text: fill(calloutText, vars) };
  const myBack = mine.filter((c) => c.wasDown && c.backAt).map((c) => toMs(c.backAt));
  const restoration = final ? (view.kind === "cut" && myBack.length ? `Your services back at ${clockOf(Math.max(...myBack))}; the cable fully repaired and tested at ${clockOf(view.restoredAt)}, ${lasted(view.elapsedMin)} after detection` : `${clockOf(view.restoredAt)}, ${lasted(view.elapsedMin)} after detection`) : view.eta ? `Expected by ${clockOf(view.eta)} (Doha time)` : null;
  return {
    subject: line(t.subject, vars),
    heading,
    subheading: clip(view.title, 140),
    blocks: [
      ...paragraphs(final ? t.finalIntro : n === 1 ? t.firstIntro : t.updateIntro, vars),
      { type: "facts", rows: [["What happened", whatHappened(view)], ["Now", statusLine(view)], ["Restoration", restoration], ["Next update", final ? "The reason-for-outage report follows within 5 working days" : nextAt ? `${clockOf(nextAt)} (every ${view.comms.everyMin} minutes), or sooner if anything changes` : null], ["Trouble ticket", client.ticket], ["Major incident", ref]] },
      { type: "list", title: "Your services", items: mine.map((c) => `${c.id} (${c.type}): ${STATE_PHRASE[c.state] ?? c.state}${c.wasDown && c.backAt ? ` since ${clockOf(c.backAt)}` : ""}`) },
      ...(callout.title || callout.text ? [{ type: "callout", tone: final ? "ok" : down ? "bad" : "info", ...callout }] : []),
      ...paragraphs(t.signOff, vars),
    ],
  };
}
/** The CRA's notification (`n` 1) or an update. */
export function craEmail(view, { n, reference, to }) {
  const t = regulatorMessages.get();
  const ref = view.mi ?? view.id;
  const tot = view.impact.totals;
  const ugn = view.impact.groups.find((g) => g.key === "life-safety");
  const rfoBy = addWorkingDays(toMs(view.restoredAt ?? view.eta ?? view.openedAt), 5);
  const f = view.facts ?? {};
  const where = view.segment ? `${view.segment.id} (${view.segment.fromName} → ${view.segment.toName}) at ${view.km} km${f.manhole ? `, near ${f.manhole.manhole}` : ""}${view.road ? `, ${view.road}` : ""}` : (view.site?.name ?? view.target);
  const cause = view.kind === "cut" ? (f.permit ? `Third-party excavation under dig permit ${f.permit.id} (${f.permit.holder})` : "Excavation without a permit (being confirmed with Ashghal)") : view.label;
  const base = { firstName: firstName(to.name), ref, n, title: view.title, label: view.label, severity: view.severity, reference, sender: PEOPLE.amira.name, senderTitle: PEOPLE.amira.title, ...signers() };
  const heading = line(n === 1 ? t.firstHeading : t.updateHeading, base);
  const vars = { ...base, heading };
  return {
    subject: line(t.subject, vars),
    heading,
    subheading: line(t.subheading, vars),
    blocks: [
      ...paragraphs(n === 1 ? t.firstIntro : t.updateIntro, vars),
      { type: "facts", rows: [["Incident", `${ref} · ${view.label} (${view.severity})`], ["Detected", whenOf(view.openedAt)], ["Where", where], ["Cause", cause], ["Services", `${tot.down} down, ${tot.rerouted} on their diverse route (${tot.circuits} on the cable)`], ["Government (UGN) circuits", ugn ? `${ugn.circuits.length}: ${ugn.down} down, ${ugn.rerouted} on their diverse route` : "None affected"], ["Clients affected", String(tot.clients)], ["5G sites off air", String(view.peak?.cellsOffAir ?? 0)], ["Homes affected", String(view.peak?.homes ?? 0)], ["Status", statusLine(view)], ["Restoration", view.status === "active" ? (view.eta ? `Expected by ${clockOf(view.eta)}` : null) : `Restored ${whenOf(view.restoredAt)}`], ["CRA reference", reference], ["Next update", view.status === "active" ? "Every 4 hours until restored" : "None: restored"], ["Reason-for-outage report", `Within 5 working days (by ${dayOf(rfoBy)})`]] },
      ...paragraphs(t.signOff, vars),
    ],
  };
}
/** The notice to the CRA's reporting agent (agent to agent). */
export function craPartnerText(view) {
  const tot = view.impact.totals;
  return line(regulatorMessages.value("partner"), { ref: view.mi ?? view.id, title: view.title, whatHappened: whatHappened(view), status: statusLine(view), down: tot.down, rerouted: tot.rerouted, clients: tot.clients });
}
/** What the war room asks Ashghal's permits agent (agent to agent): a stop-work notice for a dig, else an emergency excavation permit. */
export function ashghalRequest(room) {
  const t = ashghalMessages.get();
  const f = room.facts;
  const vars = { cable: f.segmentId, km: f.km, road: f.road ? ` (${f.road})` : "", manhole: f.manhole?.manhole ?? "our manhole", fibres: f.segment?.fibres, trench: f.trenchM, permit: f.permit?.id, holder: f.permit?.holder };
  return line(room.kind === "dig" ? (f.permit ? t.stopWork : t.stopWorkNoPermit) : f.permit ? t.excavation : t.excavationNoPermit, vars);
}
/** The reason-for-outage report's email to one client (`link`: its own report in the console, when it is online). */
export function rfoEmail(model, client, { to, link }) {
  const t = rfoMessages.get();
  const mine = model.clients.find((c) => c.client === client.client);
  const vars = { firstName: firstName(to.name), client: client.client, ref: model.ref, number: model.number, title: model.title, label: model.label, approver: model.signOff.approver, approverTitle: model.signOff.approverTitle, sender: PEOPLE.rania.name, senderTitle: PEOPLE.rania.title, link };
  return {
    subject: line(t.subject, vars),
    heading: line(t.heading, vars),
    subheading: line(t.subheading, vars),
    blocks: [
      ...paragraphs(t.intro, vars),
      { type: "facts", rows: [["Incident", `${model.ref} · ${model.label}`], ["Detected", whenOf(model.openedAt)], ["Restored", whenOf(model.restoredAt)], ["Duration", lasted(model.durationMin)], ["Root cause", model.rootCause.summary], ["Your outage", mine ? (mine.outageMin ? `${lasted(mine.outageMin)} on ${plural(mine.downCircuits, "circuit")}` : "None: your services stayed on their diverse route") : null], ["Service credits", mine?.creditQar ? `${qar(mine.creditQar)}, on your next invoice (SLA annex)` : "None due under the SLA annex"]] },
      { type: "list", title: "What QNBN is doing so it does not happen again", items: model.actions.preventive.slice(0, 4) },
      ...(link ? paragraphs(t.link, vars) : []),
      ...paragraphs(t.signOff, vars),
    ],
  };
}

// ---------- cuts to rehearse, the alarm group and the history ----------
const QUICK_CUTS = [
  ["LUS-WB-02", 7.05, "Lusail trunk cut"],
  ["WB-MS-01", 2.6, "Corniche core cut"],
  ["KH-RL-01", 14, "Ras Laffan long-haul cut"],
];
/** The cuts the empty war room offers to simulate: three cables that tell three different stories. */
export function quickCuts() {
  return QUICK_CUTS.filter(([id]) => SEGMENT[id]).map(([id, at, title]) => {
    const seg = SEGMENT[id];
    const riding = NETWORK.circuits.filter((c) => c.path.includes(id));
    const down = riding.filter((c) => !c.protection || c.protection.includes(id));
    const permit = NETWORK.permits.filter((p) => p.segment === id && Math.abs(p.km - at) < 1.2).sort((a, b) => Math.abs(a.km - at) - Math.abs(b.km - at))[0] ?? null;
    const clients = new Set(riding.map((c) => c.client)).size;
    return { kind: "cut", target: id, at, title, cable: seg.name, fibres: seg.fibres, tier: seg.tier, lengthKm: seg.lengthKm, circuits: riding.length, down: down.length, rerouted: riding.length - down.length, critical: riding.filter((c) => c.criticality === "critical").length, clients, permit: permit ? { id: permit.id, holder: permit.holder, km: permit.km } : null, detail: `${seg.fibres} fibres · ${plural(riding.length, "circuit")} (${down.length} without a working diverse route) · ${plural(clients, "client")}${permit ? ` · dig permit ${permit.id} at ${permit.km} km` : " · no dig permit on file"}` };
  });
}
/** The alarm group (server/noc/alarm-storm.js) that is about this incident, when the alarm console is installed. */
export function matchGroup(groups, room) {
  if (!Array.isArray(groups)) return null;
  const keys = [room.twinId, room.segmentId, room.target, room.mi].filter(Boolean);
  const fields = (g) => [g.incident?.id, g.incidentId, g.twinId, g.target, g.segment, g.segmentId, g.cable, g.rootCause?.target, g.root?.target];
  const g = groups.find((x) => x.incident?.id && keys.includes(x.incident.id)) ?? groups.find((x) => keys.some((k) => fields(x).includes(k))) ?? groups.find((x) => keys.some((k) => JSON.stringify(x).includes(k)));
  if (!g) return null;
  const n = (v) => (Number.isFinite(Number(v)) && v !== null && v !== "" ? Number(v) : null);
  return {
    id: g.id ?? null,
    title: clip(g.title ?? g.label ?? g.rootCause?.title ?? "", 140) || null,
    alarms: n(g.count ?? g.alarms ?? g.alarmCount ?? g.total),
    noiseRemovedPct: n(g.noiseRemovedPct),
    compression: g.compression ? clip(g.compression, 80) : null,
    reasoning: g.reasoning ? clip(g.reasoning, 400) : null,
    confidence: n(g.confidence),
    sources: Array.isArray(g.sources) ? g.sources.slice(0, 8).map((s) => (typeof s === "string" ? { label: s, count: null } : { label: s.label ?? s.name ?? s.source ?? "", count: n(s.count) })).filter((s) => s.label) : [],
  };
}
function historyItem(mi) {
  return { id: mi.id, mi: mi.id, source: "records", kind: mi.kind ?? (mi.site ? "power" : "cut"), label: mi.site ? KIND_LABEL.power : KIND_LABEL.cut, title: mi.title, target: mi.segment ?? mi.site ?? null, status: "restored", openedAt: mi.openedAt, restoredAt: mi.restoredAt, durationMin: mi.durationH != null ? Math.round(mi.durationH * 60) : null, servicesDown: mi.servicesDown ?? null, clients: mi.clients ?? null, creditsQar: mi.creditsQar ?? 0, cause: mi.causeLabel ?? null, permit: mi.permit ?? null, rfo: { number: `RFO-${String(mi.id).replace(/^MI-/, "")}`, sentAt: mi.rfoSentAt ?? null, href: `/api/noc/warroom/${encodeURIComponent(mi.id)}/rfo` } };
}
function summaryItem(view) {
  return { id: view.id, mi: view.mi, kind: view.kind, label: view.label, severity: view.severity, title: view.title, target: view.target, segmentId: view.segmentId, status: view.status, openedAt: view.openedAt, restoredAt: view.restoredAt, clock: view.clock, elapsedMin: view.elapsedMin, eta: view.eta, stage: view.stage, impact: { down: view.impact.totals.down, wasDown: view.impact.totals.wasDown, rerouted: view.impact.totals.rerouted, clients: view.impact.totals.clients, cellsOffAir: view.impact.cells.offAir, homes: view.impact.homes }, credits: { now: view.credits.now, atEta: view.credits.atEta, cap: view.credits.cap }, autopilot: view.autopilot, nextUpdateAt: view.comms.nextUpdateAt, rfo: view.rfo ? { number: view.rfo.number, sentAt: view.rfo.sentAt, href: view.links.rfo } : { number: view.facts.refs.rfo, sentAt: null, href: view.links.rfo } };
}
// ---------- the service ----------
/**
 * The war rooms, kept in data/noc-war-room.json. Every system it talks to can be replaced (`deps`, for the tests): the
 * twin (`twin`, `snapshot`), QNBN's records (`records`), email (`mailer`), the alarms (`alarms`), missions (`workflows`),
 * the partners' agents (`mesh`), the clients' representatives (`representatives`) and the clock (`now`).
 */
export class WarRoom {
  events = new EventEmitter();
  #rooms = new Map();
  #deps;
  #write = null;
  #timer = null;
  #ticking = false;
  #listener = null;
  #snap = null;
  #queue = Promise.resolve();
  #otdr = null;
  #storm = null;
  #evidenceCache = new Map();

  constructor(deps = {}) {
    this.#deps = { ...deps };
  }

  /** Replaces the systems the war room talks to (the tests use a fake twin, mailer and alarms). */
  configure(deps) {
    Object.assign(this.#deps, deps);
    return this;
  }

  #now() {
    return typeof this.#deps.now === "function" ? this.#deps.now() : Date.now();
  }
  #twin() {
    return this.#deps.twin ?? networkTwin;
  }
  #file() {
    return this.#deps.file ?? nocFile("war-room");
  }
  #snapshot({ fresh = false } = {}) {
    if (this.#deps.snapshot) return this.#deps.snapshot();
    const t = Date.now();
    if (!fresh && this.#snap && t - this.#snap.at < 800) return this.#snap.value;
    let value = {};
    try {
      value = this.#twin().view();
    } catch (error) {
      console.error("[warroom] the network twin could not be read:", error.message);
    }
    this.#snap = { at: t, value };
    return value;
  }
  async #lazy(name, load) {
    if (name in this.#deps) return this.#deps[name];
    try {
      return await load();
    } catch {
      return null;
    }
  }
  #mailer() {
    return this.#lazy("mailer", async () => (await import("../mailer.js")).mailer);
  }
  #alarms() {
    return this.#lazy("alarms", async () => (await import("../network-alarms.js")).networkAlarms);
  }
  #workflows() {
    return this.#lazy("workflows", async () => (await import("../workflows.js")).workflows);
  }
  #mesh() {
    return this.#lazy("mesh", async () => (await import("../agent-mesh.js")).agentMesh);
  }
  #otdrModule() {
    if ("otdr" in this.#deps) return Promise.resolve(this.#deps.otdr);
    return (this.#otdr ??= import("./otdr.js").catch(() => null));
  }
  #stormModule() {
    if ("storm" in this.#deps) return Promise.resolve(this.#deps.storm);
    return (this.#storm ??= import("./alarm-storm.js").catch(() => null));
  }
  async #representatives(clientId) {
    if (this.#deps.representatives) return (await this.#deps.representatives(clientId)) ?? [];
    try {
      const { representativesOf } = await import("../crm-people.js");
      return representativesOf(clientId);
    } catch {
      return [];
    }
  }
  async #person(key) {
    if ("person" in this.#deps) return (await this.#deps.person?.(key)) ?? null;
    try {
      const { crmPerson } = await import("../crm-people.js");
      return crmPerson(key);
    } catch {
      return null;
    }
  }
  /** The agent's key in this copy of the app (the edition's specialists are Agent Studio agents with their own keys). */
  async #agentKey(name, fallback) {
    if ("agentKey" in this.#deps) return this.#deps.agentKey?.(name) ?? fallback;
    try {
      const { AGENTS } = await import("../personas.js");
      return Object.values(AGENTS).find((a) => a?.name === name && (a.custom || a.industry === "telecom"))?.key ?? fallback;
    } catch {
      return fallback;
    }
  }
  async #publicBase() {
    if ("publicBase" in this.#deps) return this.#deps.publicBase;
    try {
      const { config } = await import("../config.js");
      return config.publicHost ? `https://${config.publicHost}` : null;
    } catch {
      return null;
    }
  }
  #records(read, fallback) {
    try {
      return read(this.#deps.records ?? qnbn) ?? fallback;
    } catch {
      return fallback;
    }
  }
  #incidents() {
    return this.#records((r) => r.incidents(), []);
  }
  #permits() {
    return this.#records((r) => r.permits(), []);
  }
  #ticketsOf(mi) {
    return mi ? this.#records((r) => r.tickets({ incident: mi, limit: 80 }).items, []) : [];
  }

  // ---- lifecycle ----
  async load() {
    const data = await readJson(this.#file());
    this.#rooms = new Map();
    if (data?.version === 1) for (const r of data.rooms ?? []) if (r?.id && r.facts && Array.isArray(r.stages) && r.clock) this.#rooms.set(r.id, r);
  }
  #save() {
    this.#write ??= writeQueue(this.#file(), "noc-war-room");
    const all = [...this.#rooms.values()].sort((a, b) => toMs(b.openedAt) - toMs(a.openedAt));
    const keep = new Set([...all.filter((r) => r.status === "active"), ...all.slice(0, MAX_ROOMS)].map((r) => r.id));
    for (const id of [...this.#rooms.keys()]) if (!keep.has(id)) this.#rooms.delete(id);
    return this.#write(JSON.stringify({ version: 1, rooms: [...this.#rooms.values()] }, null, 1));
  }
  #emit() {
    this.events.emit("change");
  }
  /** Resolves when what the agents send in the background (emails, partner requests) is done: for the tests. */
  idle() {
    return this.#queue;
  }
  #background(job) {
    this.#queue = this.#queue.then(job).then(
      () => {
        this.#save();
        this.#emit();
      },
      (error) => console.error("[warroom]", error.message),
    );
    return this.#queue;
  }

  /** Follows the twin's incidents and runs the agents' clock (timers unref'd). */
  start() {
    if (!this.#listener) {
      this.#listener = (event) => this.#onTwin(event).catch((error) => console.error("[warroom] twin event:", error.message));
      this.#twin().on?.("incident", this.#listener);
    }
    if (!this.#timer) {
      this.#timer = setInterval(() => this.tick().catch((error) => console.error("[warroom] tick:", error.message)), TICK_MS);
      this.#timer.unref?.();
    }
  }
  stop() {
    clearInterval(this.#timer);
    this.#timer = null;
    if (this.#listener) this.#twin().off?.("incident", this.#listener);
    this.#listener = null;
  }
  /** The demo reset: no war rooms. */
  async reset() {
    this.#rooms.clear();
    this.#evidenceCache.clear();
    await this.#save();
    this.#emit();
  }

  #create(incident, { source = "twin", mi = null } = {}) {
    const record = mi ?? this.#incidents().find((x) => x.twinId === incident.id) ?? null;
    return newRoom(incident, { mi: record, permits: this.#permits(), snapshot: this.#snapshot(), source });
  }

  async #onTwin({ type, incident } = {}) {
    const now = this.#now();
    if (type === "opened" && incident && KIND_RANK[incident.kind] !== undefined) {
      if (this.#rooms.has(incident.id)) return;
      this.#snap = null;
      this.#rooms.set(incident.id, this.#create(incident));
      await this.#tag(this.#rooms.get(incident.id));
    } else if (type === "updated" && incident) {
      const room = this.#rooms.get(incident.id);
      if (!room) return;
      const started = incident.missionId && incident.missionId !== room.missionId;
      if (incident.missionId) room.missionId = incident.missionId;
      if (incident.alarmId) room.alarmId = incident.alarmId;
      if (started) await this.#tag(room);
      if (started || incident.runbookStatus) pushEvent(room, { at: repNow(room, now), real: now, who: PEOPLE.yousef, tone: incident.missionId ? "ai" : "warn", text: incident.runbookStatus ? `Runbook: ${incident.runbookStatus}.` : `Runbook mission ${incident.missionId} started by the alarm.` });
    } else if (type === "resolved" && incident) {
      const room = this.#rooms.get(incident.id);
      if (!room || room.status !== "active") return;
      await this.#complete(room, "restored", repNow(room, now), { by: "Live Operations", external: true, note: "Restored in Live Operations" });
    } else if (type === "reset") {
      for (const room of this.#rooms.values()) {
        if (room.status !== "active" || room.source !== "twin") continue;
        Object.assign(room, { status: "closed", closedAt: iso(now) });
        room.autopilot.on = false;
        pushEvent(room, { at: repNow(room, now), real: now, who: PEOPLE.yousef, tone: "info", text: "The network twin was reset: this war room is closed." });
      }
    } else return;
    await this.#save();
    this.#emit();
  }

  /** War rooms for the incidents open now (the twin's, and QNBN's records' own); rooms whose incident ended are closed. */
  async #sync(snapshot) {
    let changed = false;
    const incidents = snapshot.incidents ?? [];
    const open = incidents.filter((i) => i.status !== "resolved" && KIND_RANK[i.kind] !== undefined);
    for (const inc of open) {
      if (this.#rooms.has(inc.id)) continue;
      this.#rooms.set(inc.id, this.#create(inc));
      changed = true;
    }
    for (const room of [...this.#rooms.values()]) {
      if (room.status !== "active" || room.source !== "twin") continue;
      const inc = incidents.find((i) => i.id === room.twinId);
      if (inc?.status === "resolved") {
        await this.#complete(room, "restored", repNow(room, this.#now()), { by: "Live Operations", external: true, note: "Restored in Live Operations" });
        changed = true;
      } else if (!inc && incidents.length < 12 && !this.#deps.keepOrphans) {
        Object.assign(room, { status: "closed", closedAt: iso(this.#now()) });
        room.autopilot.on = false;
        changed = true;
      }
    }
    for (const mi of this.#incidents()) {
      if (mi.status !== "open" || open.some((i) => i.id === mi.twinId)) continue;
      if ([...this.#rooms.values()].some((r) => r.mi === mi.id || r.id === mi.id || (mi.twinId && r.twinId === mi.twinId))) continue;
      const target = mi.segment ?? mi.site;
      if (!target) continue;
      const inc = { id: mi.id, kind: mi.kind ?? (mi.site ? "power" : "cut"), target, at: mi.openedAt, lat: mi.lat, lon: mi.lon, km: null, title: mi.title, status: "active", impact: null };
      this.#rooms.set(mi.id, this.#create(inc, { source: "records", mi }));
      changed = true;
    }
    return changed;
  }

  // ---- the clock: the agents' schedule, splicing, updates and escalations ----
  /** One beat: every active room moves on to where its clock is. */
  async tick() {
    if (this.#ticking) return false;
    this.#ticking = true;
    let changed = false;
    try {
      const now = this.#now();
      for (const room of [...this.#rooms.values()]) if (room.status === "active" && (await this.#progress(room, now))) changed = true;
      if (changed) {
        await this.#save();
        this.#emit();
      }
    } finally {
      this.#ticking = false;
    }
    return changed;
  }

  async #progress(room, now) {
    let changed = false;
    const plan = planFor(room.kind, room.facts);
    if (room.autopilot?.on && room.autopilot.schedule) {
      for (const s of plan) {
        if (room.status !== "active") break;
        if (stageOf(room, s.key)?.at) continue;
        const due = toMs(room.autopilot.schedule[s.key]);
        if (due == null || due > repNow(room, now)) break;
        await this.#complete(room, s.key, due, { by: s.owner?.name ?? null, auto: true });
        changed = true;
      }
    }
    if (room.status !== "active") return changed;
    const rep = repNow(room, now);
    if (await this.#spliceProgress(room, rep, plan)) changed = true;
    if (room.status !== "active") return changed;
    // The agents post the P1 update on every client's trouble ticket every 30 minutes; emails go with the first notice
    // and the restoration notice (and whenever someone presses "Send update now").
    const next = toMs(room.comms.nextUpdateAt);
    if (room.autopilot?.on && next != null && next <= rep && stageAt(room, "acknowledged") != null) {
      await this.#sendUpdate(room, { at: next, by: PEOPLE.rania.name, auto: true, channel: "portal" });
      changed = true;
    }
    if (SEVERITY[room.kind] === "P1") {
      const opened = toMs(room.openedAt);
      if (!room.escalations.director && rep >= opened + 60 * MIN) {
        room.escalations.director = iso(opened + 60 * MIN);
        pushEvent(room, { at: opened + 60 * MIN, real: now, who: PEOPLE.manager, tone: "warn", text: "P1 at 1 hour: the Director of Operations is informed (QNBN's escalation rule)." });
        changed = true;
      }
      if (!room.escalations.ceo && room.summary?.national && rep >= opened + 120 * MIN) {
        room.escalations.ceo = iso(opened + 120 * MIN);
        pushEvent(room, { at: opened + 120 * MIN, real: now, who: PEOPLE.manager, tone: "warn", text: "P1 with national impact at 2 hours: the CEO office is informed." });
        changed = true;
      }
    }
    return changed;
  }

  /** The crew splices whatever mode the room is in: each priority group announced, every eighth of the cable, then done. */
  async #spliceProgress(room, rep, plan) {
    const s = room.facts.splice;
    const key = spliceKeyOf(room.kind);
    if (!key || !s?.total || stageOf(room, key)?.at) return false;
    const i = plan.findIndex((p) => p.key === key);
    const startedAt = stageAt(room, plan[i - 1]?.key);
    if (startedAt == null) return false;
    const done = clamp(Math.floor(((rep - startedAt) / MIN - s.setupMin) * s.rate), 0, s.total);
    const timeOf = (k) => startedAt + (s.setupMin + k / s.rate) * MIN;
    const told = (room.splicing ??= { groups: [], milestone: 0 });
    let changed = false;
    for (const g of s.groups ?? []) {
      if (done < g.to || told.groups.includes(g.key) || g.to >= s.total) continue;
      told.groups.push(g.key);
      pushEvent(room, { ...groupEvent(room, g), at: timeOf(g.to), stage: key });
      changed = true;
    }
    const eighth = Math.floor((done / s.total) * 8);
    if (eighth > told.milestone && done < s.total) {
      told.milestone = eighth;
      pushEvent(room, { at: rep, stage: key, who: partnerOf(room.facts.crew.name, "Gulf FiberWorks"), tone: "info", text: `${room.kind === "cut" ? "Splicing" : "Re-splicing"}: ${done} of ${s.total} fibres (${Math.round((done / s.total) * 100)}%).` });
      changed = true;
    }
    if (done >= s.total) {
      await this.#complete(room, key, timeOf(s.total), { by: room.facts.crew.name, auto: Boolean(room.autopilot?.on) });
      changed = true;
    }
    return changed;
  }

  /** A stage done at `at` (and any earlier one not yet recorded): its story, what the agents do next, and the restoration. */
  async #complete(room, key, at, { by = null, auto = false, external = false, note = null } = {}) {
    const plan = planFor(room.kind, room.facts);
    const idx = plan.findIndex((s) => s.key === key);
    if (idx < 0) throw fail(400, `This incident has no stage “${clip(key, 30)}”`);
    if (stageOf(room, key).at) return false;
    const recorded = [];
    for (let i = 1; i < idx; i++) {
      const st = stageOf(room, plan[i].key);
      if (st && !st.at) {
        Object.assign(st, { at: iso(at), by, auto: Boolean(auto), note: `Recorded with “${plan[idx].label}”` });
        recorded.push(plan[i].key);
      }
    }
    Object.assign(stageOf(room, key), { at: iso(at), by, auto: Boolean(auto), note: note ? clip(note, 200) : null });
    for (const k of [...recorded, key]) {
      if (k === "located") await this.#locate(room);
      for (const e of narrate(room, k, at)) pushEvent(room, { ...e, at, stage: k, real: this.#now() });
      if ((k === "permit" && room.kind === "cut") || (k === "stopped" && room.kind === "dig")) this.#permitReply(room, at);
    }
    if (auto) this.#agentsAct(room, key, at);
    if (key === "restored") await this.#restored(room, at, { by, external });
    if (key === "rfo" && room.status === "restored") Object.assign(room, { status: "closed", closedAt: iso(this.#now()) });
    return true;
  }

  /** What the agents do by themselves when they run the room: the first notice, the CRA, the request to Ashghal. */
  #agentsAct(room, key, at) {
    const logged = (promise) => promise.catch((error) => console.error("[warroom]", error.message));
    if (key === "acknowledged" && SEVERITY[room.kind] === "P1") logged(this.#sendUpdate(room, { at, by: PEOPLE.rania.name, auto: true, channel: "email" }));
    if (key === "located" && room.summary?.national && !room.comms.cra.length) logged(this.#notifyCra(room, { at, by: PEOPLE.amira.name, auto: true }));
    if ((key === "dispatched" && room.kind === "cut") || (key === "located" && room.kind === "dig")) this.#askAshghal(room, at);
  }

  async #restored(room, at, { by, external }) {
    const now = this.#now();
    const wasAuto = Boolean(room.autopilot?.on);
    Object.assign(room, { status: "restored", restoredAt: iso(at) });
    room.comms.nextUpdateAt = null;
    room.autopilot = { ...room.autopilot, on: false, schedule: null, completedAt: wasAuto ? iso(now) : (room.autopilot?.completedAt ?? null) };
    reanchor(room, now, 1);
    if (!external && room.source === "twin") {
      try {
        await this.#twin().restore(room.target);
      } catch (error) {
        if (error.status !== 404) pushEvent(room, { at, real: now, who: PEOPLE.yousef, tone: "warn", text: `Live Operations could not be restored: ${clip(error.message, 160)}` });
      }
    }
    if (!wasAuto) return;
    if (SEVERITY[room.kind] === "P1") this.#sendUpdate(room, { at, by: PEOPLE.rania.name, auto: true, channel: "email", final: true }).catch((error) => console.error("[warroom]", error.message));
    this.#background(async () => {
      if (!room.rfo) await this.#prepareRfo(room, { auto: true });
    });
    if (room.kind === "cut") pushEvent(room, { at: at + MIN, real: now, who: PEOPLE.basel, tone: "info", text: `Cost-recovery file opened against ${room.facts.contractor}${room.facts.permit ? ` under ${room.facts.permit.id}` : ""}: the RFTS and OTDR traces, photos, the GPS position and the stop-work notice are kept. Raise the damage claim when the costs are confirmed.` });
  }

  async #locate(room) {
    if (!room.segmentId || room.locate) return;
    const otdr = await this.#otdrModule();
    if (typeof otdr?.locateBreak !== "function") return;
    try {
      const r = await otdr.locateBreak(room.segmentId, { state: this.#snapshot() });
      if (!r) return;
      const num = (v) => (Number.isFinite(Number(v)) && v !== null ? Number(v) : null);
      room.locate = {
        routeKm: num(r.cableKm ?? r.routeKm) != null ? round(num(r.cableKm ?? r.routeKm), 2) : null,
        accuracyM: num(r.fromBothEnds?.accuracyM ?? r.accuracyM) != null ? Math.round(num(r.fromBothEnds?.accuracyM ?? r.accuracyM)) : null,
        opticalKm: num(r.opticalKm),
        reflectanceDb: num(r.reflectanceDb),
        mapping: typeof r.mapping?.text === "string" ? clip(r.mapping.text, 240) : null,
        nearest: r.nearest ? { closureId: r.nearest.closureId ?? null, manhole: r.nearest.manhole ?? null, distanceM: num(r.nearest.distanceM) != null ? Math.round(num(r.nearest.distanceM)) : null } : null,
        likelyCause: typeof r.likelyCause === "string" ? clip(r.likelyCause, 200) : clip(r.likelyCause?.text ?? r.likelyCause?.label ?? r.likelyCause?.cause ?? "", 200) || null,
        permits: Array.isArray(r.permitsNearby) ? r.permitsNearby.slice(0, 4).map((p) => ({ id: p.id ?? p.permit ?? null, holder: p.holder ?? null, distanceM: num(p.distanceM) })) : [],
      };
      const same = room.locate.permits.find((p) => p.id && p.id === room.facts.permit?.id && p.distanceM != null);
      if (same) room.facts.permit.distanceM = Math.round(same.distanceM);
    } catch (error) {
      console.warn("[warroom] the OTDR locator did not answer:", error.message);
    }
    if (!room.trace && typeof otdr.traceFor === "function") {
      try {
        room.trace = compactTrace(await otdr.traceFor(room.segmentId, { state: this.#snapshot() }));
      } catch {
        room.trace = null;
      }
    }
  }

  /** Basel asks Ashghal's permits agent over A2A (when the partners are reachable; the exchange is kept either way). */
  #askAshghal(room, at) {
    const f = room.facts;
    const text = ashghalRequest(room);
    if (room.a2a.some((x) => x.direction === "out")) return;
    const entry = { n: room.a2a.length + 1, at: iso(at), real: iso(this.#now()), direction: "out", from: PEOPLE.basel.name, to: "Ashghal Permits Agent", purpose: room.kind === "dig" ? "Stop-work notice" : "Emergency excavation permit", text, state: "sent", reply: null, exchangeId: null };
    room.a2a.push(entry);
    this.#background(async () => {
      const mesh = await this.#mesh();
      if (typeof mesh?.send !== "function") {
        entry.state = "recorded";
        return;
      }
      const from = await this.#agentKey(PEOPLE.basel.name, "operations");
      try {
        const r = await mesh.send({ partner: "ashghal-permits", text, data: { cable: f.segmentId, km: f.km, manhole: f.manhole?.manhole ?? null, excavationMetres: f.trenchM, permit: f.permit?.id ?? null }, from, missionId: room.missionId ?? null, purpose: entry.purpose });
        Object.assign(entry, { state: r?.state ?? "completed", reply: clip(r?.reply, 600) || null, exchangeId: r?.exchange?.id ?? null, ms: r?.exchange?.ms ?? null });
      } catch (error) {
        Object.assign(entry, { state: "failed", error: clip(error.message, 200) });
      }
    });
  }
  #permitReply(room, at) {
    const f = room.facts;
    if (!room.a2a.some((x) => x.direction === "out")) this.#askAshghal(room, Math.max(toMs(room.openedAt), at - 12 * MIN));
    if (room.a2a.some((x) => x.direction === "in")) return;
    const text =
      room.kind === "dig"
        ? `Stop-work notice ${f.refs.stopWork} issued to ${f.contractor}${f.permit ? ` under permit ${f.permit.id}` : ""}; Ashghal's project engineer ${PEOPLE.ashghal.name} informed and on his way.`
        : `Approved: emergency excavation permit ${f.refs.emergencyPermit}, valid 24 hours, for ${f.trenchM} m at ${f.km} km. Conditions: a traffic management plan and barriers, hand-dug trial holes within 3 m of other utilities, reinstatement to Ashghal's standard.${f.permit ? ` Stop-work notice ${f.refs.stopWork} issued to ${f.contractor} under ${f.permit.id}.` : ""}`;
    room.a2a.push({ n: room.a2a.length + 1, at: iso(at), real: iso(this.#now()), direction: "in", from: "Ashghal Permits Agent", to: PEOPLE.basel.name, purpose: room.kind === "dig" ? "Stop-work notice" : "Emergency excavation permit", text, reference: room.kind === "dig" ? f.refs.stopWork : f.refs.emergencyPermit, state: "completed" });
  }
  // ---- client updates and the CRA ----
  async #sendUpdate(room, { at = null, by = null, auto = false, channel = "email", final = false, wait = false } = {}) {
    const now = this.#now();
    const when = at ?? repNow(room, now);
    const view = this.#viewOf(room);
    const n = room.comms.updates.length + 1;
    const nextAt = final || room.status !== "active" ? null : when + view.comms.everyMin * MIN;
    const clients = view.impact.clients.filter((c) => c.id || c.contact);
    const entry = { n, at: iso(when), real: iso(now), channel, auto, by, final, nextAt: iso(nextAt), summary: statusLine(view), clients: clients.map((c) => ({ client: c.client, id: c.id, short: c.short, ticket: c.ticket, to: null, status: channel === "portal" ? "posted" : "sending" })) };
    room.comms.updates.push(entry);
    if (room.comms.updates.length > 60) room.comms.updates.splice(0, room.comms.updates.length - 60);
    room.comms.nextUpdateAt = iso(nextAt);
    const what = final ? "Restoration notice" : n === 1 ? "First notice" : `Update ${n}`;
    pushEvent(room, { at: when, real: now, who: PEOPLE.rania, tone: final ? "ok" : "info", channel, text: channel === "portal" ? `${what} posted on ${plural(clients.length, "trouble ticket")} in the TT web portal: ${entry.summary}` : `${what} emailed to ${plural(clients.length, "client")}, the same facts to each: ${entry.summary}` });
    if (channel !== "email") return entry;
    const job = () => this.#emailClients(room, view, entry, { final });
    if (wait) await job();
    else this.#background(job);
    return entry;
  }

  async #emailClients(room, view, entry, { final }) {
    const mailer = await this.#mailer();
    const agentKey = await this.#agentKey(PEOPLE.rania.name, "concierge");
    for (const row of entry.clients) {
      const client = view.impact.clients.find((c) => c.client === row.client);
      const to = await this.#contactFor(client);
      row.to = to ? `${to.name}${to.role ? `, ${to.role}` : ""}` : null;
      if (typeof mailer?.send !== "function" || !to) {
        Object.assign(row, { status: "not sent", reason: !to ? "No representative on file" : "Email is not set up (Admin › Communications)" });
        continue;
      }
      try {
        const record = await mailer.send({ agentKey, to: to.contact, cc: to.cc, kind: "incident-update", workflowId: room.missionId ?? null, ...updateEmail(view, client, { n: entry.n, final, to, nextAt: entry.nextAt }) });
        Object.assign(row, { status: record?.status ?? "sent", emailId: record?.id ?? null, reason: record?.reason ?? null });
      } catch (error) {
        Object.assign(row, { status: "failed", reason: clip(error.message, 160) });
      }
    }
  }

  /** The client's representative who gets the notices (its primary contact), with its technical people copied. */
  async #contactFor(client) {
    if (!client) return null;
    const reps = client.id ? await this.#representatives(client.id) : [];
    const main = reps.find((r) => r.primary) ?? reps[0] ?? null;
    const pack = client.contact ? PACK[client.contact] : null;
    if (!main && !pack) return null;
    const asContact = (r) => ({ key: r.contactKey ?? `rep:${r.id}`, name: r.name, role: r.role, email: r.email, realEmail: r.email });
    const contact = main ? asContact(main) : { key: client.contact, name: pack.name, role: pack.role, email: CLIENT_REACH.email || null, realEmail: CLIENT_REACH.email || null };
    return { name: contact.name, role: contact.role, contact, cc: reps.filter((r) => r !== main && r.kind === "technical").map(asContact) };
  }

  async #notifyCra(room, { at = null, by = null, auto = false, wait = false } = {}) {
    const now = this.#now();
    const when = at ?? repNow(room, now);
    const view = this.#viewOf(room);
    const n = room.comms.cra.length + 1;
    const entry = { n, at: iso(when), real: iso(now), by, auto, reference: room.facts.refs.cra, to: `${PEOPLE.cra.name}, ${PEOPLE.cra.title} (CRA)`, status: "sending", a2a: null };
    room.comms.cra.push(entry);
    pushEvent(room, { at: when, real: now, who: PEOPLE.amira, tone: "info", channel: "cra", text: `${n === 1 ? "Major incident notified to the CRA" : `Update ${n} sent to the CRA`} (reference ${entry.reference}); ${PEOPLE.regulatory.name} copied.` });
    const email = async () => {
      const mailer = await this.#mailer();
      const agentKey = await this.#agentKey(PEOPLE.amira.name, "finance");
      if (typeof mailer?.send !== "function") return Object.assign(entry, { status: "not sent", reason: "Email is not set up (Admin › Communications)" });
      const person = await this.#person("client:ACC-CRA");
      const to = person ? { key: person.key, name: person.name, role: person.role, email: person.email ?? (CLIENT_REACH.email || null), realEmail: person.realEmail || null } : { key: "c_cra", name: PEOPLE.cra.name, role: PEOPLE.cra.title, email: CLIENT_REACH.email || null, realEmail: CLIENT_REACH.email || null };
      const cc = [
        { name: PEOPLE.regulatory.name, role: PEOPLE.regulatory.title, realEmail: STAFF_REACH.c_regulatory },
        { name: PEOPLE.manager.name, role: PEOPLE.manager.title, realEmail: STAFF_REACH.c_noc_manager },
      ];
      try {
        const record = await mailer.send({ agentKey, to, cc, kind: "regulatory", workflowId: room.missionId ?? null, ...craEmail(view, { n, reference: entry.reference, to }) });
        Object.assign(entry, { status: record?.status ?? "sent", emailId: record?.id ?? null, reason: record?.reason ?? null });
      } catch (error) {
        Object.assign(entry, { status: "failed", reason: clip(error.message, 160) });
      }
    };
    const partner = async () => {
      const mesh = await this.#mesh();
      if (typeof mesh?.send !== "function") return;
      try {
        const r = await mesh.send({ partner: "cra-reporting", text: craPartnerText(view), data: { incident: room.mi ?? room.id, cable: room.segmentId, servicesDown: view.impact.totals.down, clients: view.impact.totals.clients }, from: await this.#agentKey(PEOPLE.amira.name, "finance"), missionId: room.missionId ?? null, purpose: "Major incident notification" });
        entry.a2a = { state: r?.state ?? "completed", reply: clip(r?.reply, 400) || null, exchangeId: r?.exchange?.id ?? null };
      } catch (error) {
        entry.a2a = { state: "failed", reply: null, error: clip(error.message, 160) };
      }
    };
    if (wait) await email();
    else this.#background(email);
    this.#background(partner);
    return entry;
  }

  // ---- the runbook mission ----
  /**
   * The runbook mission joins its incident in the AI workforce's view (server/noc/workforce.js finds missions by their
   * context): the war room's panel shows it with the triage the duty manager hands over. A mission with a context keeps it.
   */
  async #tag(room) {
    if (!room?.missionId) return;
    const wf = await this.#workflows();
    if (typeof wf?.update !== "function" || typeof wf?.get !== "function") return;
    const w = wf.get(room.missionId);
    if (!w || w.data?.context) return;
    try {
      await wf.update(room.missionId, (x) => {
        if (x.data?.context) return false;
        x.data = { ...(x.data ?? {}), context: { kind: "incident", id: room.id, label: clip(`${room.severity} ${room.title}`, 120), service: null, playbook: null, area: "noc" } };
      });
    } catch (error) {
      console.error("[warroom] the runbook mission could not join its incident:", error.message);
    }
  }
  async #missionRunning(room) {
    const twinIncident = (this.#snapshot().incidents ?? []).find((i) => i.id === room.twinId);
    const id = room.missionId ?? twinIncident?.missionId ?? null;
    if (!id) return null;
    const wf = await this.#workflows();
    const w = wf?.get?.(id) ?? null;
    if (w && !FINAL.has(w.status)) {
      room.missionId = id;
      await this.#tag(room);
      return w;
    }
    return null;
  }
  async #scenarioOf(runbook) {
    if ("scenarioOf" in this.#deps) return (await this.#deps.scenarioOf?.(runbook)) ?? null;
    if (!runbook) return null;
    const [{ designer }, { industry }] = await Promise.all([import("../designer.js"), import("../industry.js")]);
    const pack = industry.active().id;
    return designer.editionScenarios().find((s) => s.industry === pack && s.name === runbook && s.trigger?.type === "signal")?.id ?? null;
  }
  async #raiseAlarm(room, { by, asOperator }) {
    const alarms = await this.#alarms();
    if (typeof alarms?.raise !== "function") return;
    const now = this.#now();
    const text = room.facts.alarm || `CRITICAL ALARM · ${room.label} on ${room.target}: ${room.title}.`;
    let scenarioId = null;
    try {
      scenarioId = await this.#scenarioOf(room.facts.runbook);
    } catch {
      scenarioId = null;
    }
    try {
      const alarm = await asOperator(() => alarms.raise({ text, channel: "twin", from: by, scenarioId }));
      room.alarmId = alarm?.id ?? room.alarmId;
      room.missionId = alarm?.missionId ?? room.missionId;
      await this.#tag(room);
      pushEvent(room, { at: repNow(room, now), real: now, who: PEOPLE.yousef, tone: alarm?.missionId ? "ai" : "warn", text: `No runbook mission was running: alarm ${alarm?.id ?? ""} raised again. ${alarm?.statusText ?? ""}`.trim() });
    } catch (error) {
      pushEvent(room, { at: repNow(room, now), real: now, who: PEOPLE.yousef, tone: "warn", text: `No runbook mission started (${clip(error.message, 140)}); the agents run the war room without it.` });
    }
  }
  /** The agents' plan for the stages left, and the clock speed that fits it in about five real minutes. */
  #schedule(room, now = this.#now()) {
    const rep = repNow(room, now);
    const proj = project(room, rep);
    const schedule = {};
    for (const s of planFor(room.kind, room.facts)) if (s.key !== "rfo" && !stageOf(room, s.key)?.at && proj[s.key]?.end != null) schedule[s.key] = iso(proj[s.key].end);
    const ends = Object.values(schedule).map(toMs);
    const end = toMs(schedule.restored) ?? (ends.length ? Math.max(...ends) : rep);
    const speed = round(clamp((end - rep) / DEMO_RUN_MS, 12, 150), 1);
    reanchor(room, now, speed);
    room.autopilot = { ...room.autopilot, schedule, speed };
  }

  // ---- reading ----
  #find(id) {
    const key = String(id ?? "");
    return this.#rooms.get(key) ?? [...this.#rooms.values()].find((r) => r.mi === key || r.twinId === key) ?? null;
  }
  #need(id) {
    const room = this.#find(id);
    if (!room) throw fail(404, `No war room for ${clip(id, 40)}: it opens with the incident`);
    return room;
  }
  #viewOf(room, evidence = null) {
    const view = roomView(room, this.#snapshot(), { now: this.#now(), tickets: this.#ticketsOf(room.mi), evidence });
    room.peak = { ...view.peak };
    return view;
  }
  async #evidence(room, snapshot, { trace = false } = {}) {
    const cached = this.#evidenceCache.get(room.id);
    const out = cached && Date.now() - cached.at < 10_000 && (!trace || cached.value.trace) ? { ...cached.value } : { alarms: null, trace: null };
    if (!cached || Date.now() - cached.at >= 10_000) {
      const storm = await this.#stormModule();
      if (typeof storm?.alarmView === "function") {
        try {
          out.alarms = matchGroup((await storm.alarmView({ minutes: 360, state: snapshot }))?.groups, room);
        } catch {
          out.alarms = null;
        }
      }
    }
    if (trace && !out.trace && room.segmentId) {
      const otdr = room.trace ? null : await this.#otdrModule();
      if (room.trace) out.trace = room.trace;
      else if (typeof otdr?.traceFor === "function") {
        try {
          out.trace = compactTrace(await otdr.traceFor(room.segmentId, { state: snapshot }));
        } catch {
          out.trace = null;
        }
      }
    }
    this.#evidenceCache.set(room.id, { at: Date.now(), value: out });
    return out;
  }

  /** Every war room open now (cuts first), the latest restored with their reports, and the cuts to rehearse. */
  async list() {
    const snapshot = this.#snapshot();
    if (await this.#sync(snapshot)) await this.#save();
    const rooms = [...this.#rooms.values()];
    const active = rooms.filter((r) => r.status === "active").sort((a, b) => KIND_RANK[a.kind] - KIND_RANK[b.kind] || toMs(b.openedAt) - toMs(a.openedAt)).map((r) => summaryItem(this.#viewOf(r)));
    const done = rooms.filter((r) => r.status !== "active").sort((a, b) => toMs(b.restoredAt ?? b.closedAt ?? b.openedAt) - toMs(a.restoredAt ?? a.closedAt ?? a.openedAt)).slice(0, 8).map((r) => summaryItem(this.#viewOf(r)));
    const history = this.#incidents()
      .filter((mi) => mi.status !== "open" && toMs(mi.restoredAt) != null && toMs(mi.restoredAt) <= Date.now() && !rooms.some((r) => r.mi === mi.id))
      .sort((a, b) => toMs(b.openedAt) - toMs(a.openedAt))
      .slice(0, 6)
      .map(historyItem);
    return { at: iso(this.#now()), active, recent: [...done, ...history].slice(0, 10), quick: quickCuts(), rules: { updatesEveryMin: UPDATE_EVERY_MIN, firstNoticeMin: FIRST_NOTICE_MIN, credits: creditRule(), p1: "P1: response within 15 minutes, engineer on site within 2 hours, restoration target 4 hours, client updates every 30 minutes; the RFO within 5 working days." } };
  }

  /** One war room (or a past major incident from QNBN's records). */
  async get(id) {
    const snapshot = this.#snapshot();
    if (await this.#sync(snapshot)) await this.#save();
    const room = this.#find(id);
    if (room) return this.#viewOf(room, await this.#evidence(room, snapshot));
    const mi = this.#incidents().find((x) => x.id === id);
    if (mi) return { ...historyItem(mi), history: true };
    throw fail(404, `No major incident ${clip(id, 40)}`);
  }

  // ---- acting ----
  /** Records the next stage (or a named one) at the room's clock. */
  async stage(id, { stage = null, note = null, by = null } = {}) {
    const room = this.#need(id);
    if (room.status !== "active") throw fail(409, `${room.title} is already restored${room.status === "restored" ? ": the reason-for-outage report comes next" : ""}`);
    const plan = planFor(room.kind, room.facts);
    const key = stage ? String(stage) : plan.find((s) => !stageOf(room, s.key)?.at)?.key;
    const spec = plan.find((s) => s.key === key);
    if (!spec) throw fail(400, `Choose a stage of this incident: ${plan.map((s) => s.key).join(", ")}`);
    if (key === "rfo") throw fail(409, "The last stage is the reason-for-outage report: prepare it, then send it to the clients");
    if (stageOf(room, key).at) throw fail(409, `“${spec.label}” is already recorded`);
    await this.#complete(room, key, repNow(room, this.#now()), { by, auto: false, note });
    if (room.autopilot?.on && room.status === "active") this.#schedule(room);
    await this.#save();
    this.#emit();
    return this.#viewOf(room);
  }

  /** "Let the agents run it": the runbook mission (raised again if none is running) and the stages on the agents' clock. */
  async autopilot(id, { on = true, by = null, asOperator = (fn) => fn() } = {}) {
    const room = this.#need(id);
    const now = this.#now();
    if (on) {
      if (room.status !== "active") throw fail(409, "This incident is restored: there is nothing left for the agents to run");
      if (!room.autopilot?.on) {
        if (!(await this.#missionRunning(room))) await this.#raiseAlarm(room, { by, asOperator });
        this.#schedule(room, now);
        Object.assign(room.autopilot, { on: true, since: iso(now), by, completedAt: null });
        pushEvent(room, { at: repNow(room, now), real: now, who: PEOPLE.yousef, tone: "ai", text: `The agents run the restoration${by ? ` for ${by}` : ""}, stage by stage on QNBN's runbook. Their clock runs ×${room.clock.speed}: every time shown is the time it stands for.` });
        // Stages a person recorded before the agents took over: the duties those stages carry that nobody did yet.
        const rep = repNow(room, now);
        if (stageAt(room, "acknowledged") != null && SEVERITY[room.kind] === "P1" && !room.comms.updates.some((u) => u.channel === "email")) this.#agentsAct(room, "acknowledged", rep);
        if (stageAt(room, "located") != null && room.summary?.national && !room.comms.cra.length) this.#agentsAct(room, "located", rep);
      }
    } else if (room.autopilot?.on) {
      reanchor(room, now, 1);
      Object.assign(room.autopilot, { on: false, schedule: null });
      pushEvent(room, { at: repNow(room, now), real: now, who: PEOPLE.manager, tone: "info", text: `${by ?? "The duty NOC manager"} took the restoration back from the agents: the clock runs in real time again.` });
    }
    await this.#save();
    this.#emit();
    return this.#viewOf(room);
  }

  /** "Send update now": Rania emails every affected client the same facts (the restoration notice once restored). */
  async sendUpdate(id, { by = null } = {}) {
    const room = this.#need(id);
    if (room.status === "closed") throw fail(409, "This incident is closed: its reason-for-outage report has gone to the clients");
    const final = room.status === "restored";
    if (final && room.comms.updates.some((u) => u.final && u.channel === "email")) throw fail(409, "The restoration notice has gone to every client: the reason-for-outage report comes next");
    const update = await this.#sendUpdate(room, { by, channel: "email", final, wait: true });
    await this.#save();
    this.#emit();
    return { update, view: this.#viewOf(room) };
  }

  /** Amira notifies the CRA (and sends it an update on a later call). */
  async notifyCra(id, { by = null } = {}) {
    const room = this.#need(id);
    const notice = await this.#notifyCra(room, { by, wait: true });
    await this.#save();
    this.#emit();
    return { notice, view: this.#viewOf(room) };
  }

  async #prepareRfo(room, { by = null, auto = false } = {}) {
    const view = this.#viewOf(room);
    const model = rfoModel(view, {});
    const summary = await this.#aiSummary(model);
    const at = repNow(room, this.#now());
    room.rfo = { number: room.facts.refs.rfo, preparedAt: iso(at), preparedBy: PEOPLE.rania.name, requestedBy: by, approvedBy: null, sentAt: null, summary: summary.text, source: summary.source, clients: model.clients.length, creditsQar: model.totals.creditsQar, recipients: [] };
    pushEvent(room, { at, real: this.#now(), who: PEOPLE.rania, tone: "ai", text: `${reportOf(room.kind).name} ${room.rfo.number} drafted${auto ? " by the agents" : ""} for ${PEOPLE.manager.name}'s sign-off: ${plural(model.clients.length, "client")}, ${qar(model.totals.creditsQar)} in service credits.` });
    return room.rfo;
  }
  /** The report's summary in plain words: the model's, grounded in the facts, or the rules' when no model is set up. */
  async #aiSummary(model) {
    const fallback = { text: rulesSummary(model), source: "rules" };
    if ("ai" in this.#deps && !this.#deps.ai) return fallback;
    try {
      const { config } = await import("../config.js");
      if (!config.chat.endpoint || !config.chat.deployment) return fallback;
      const { chatJson } = await import("../azure.js");
      const facts = { incident: model.ref, title: model.title, detected: whenOf(model.openedAt), restored: whenOf(model.restoredAt), durationMin: model.durationMin, rootCause: model.rootCause, impact: model.totals, clients: model.clients.map((c) => ({ client: c.client, downCircuits: c.downCircuits, reroutedCircuits: c.reroutedCircuits, outageMin: c.outageMin, creditQar: c.creditQar })), timeline: model.timeline.map((t) => ({ stage: t.label, at: whenOf(t.at), owner: t.owner })) };
      const result = await chatJson([{ role: "system", content: "You are Rania, QNBN's major incident communications agent, writing the summary paragraph of a reason-for-outage report for QNBN's clients. Use ONLY the JSON facts given; never invent numbers, names, causes or times. Plain, calm and exact; 3 to 5 sentences; Doha times as given. Return JSON only: {\"summary\": \"…\"}." }, { role: "user", content: JSON.stringify(facts).slice(0, 9000) }], { maxTokens: 600, timeoutMs: 20_000 });
      const text = clip(result?.summary, 1200);
      return text ? { text, source: "ai" } : fallback;
    } catch (error) {
      console.warn("[warroom] RFO summary from the rules:", error.message);
      return fallback;
    }
  }

  /** Prepares the reason-for-outage report (after the restoration). */
  async prepareRfo(id, { by = null } = {}) {
    const room = this.#need(id);
    if (room.status === "active") throw fail(409, "The reason-for-outage report follows the restoration: until then the report shows the timeline so far as a draft");
    const rfo = await this.#prepareRfo(room, { by });
    await this.#save();
    this.#emit();
    return { rfo, href: `/api/noc/warroom/${encodeURIComponent(room.id)}/rfo` };
  }

  /** Sends each affected client its reason-for-outage report, signed off by the duty NOC manager: the last stage. */
  async sendRfo(id, { by = null } = {}) {
    const room = this.#need(id);
    if (room.status === "active") throw fail(409, "Restore the service first: the reason-for-outage report follows the restoration");
    if (room.rfo?.sentAt) throw fail(409, `${room.rfo.number} was sent on ${whenOf(room.rfo.sentAt)}`);
    if (!room.rfo) await this.#prepareRfo(room, { by });
    const view = this.#viewOf(room);
    const model = rfoModel(view, { summary: room.rfo.summary });
    const at = repNow(room, this.#now());
    const mailer = await this.#mailer();
    const agentKey = await this.#agentKey(PEOPLE.rania.name, "concierge");
    const base = await this.#publicBase();
    const recipients = [];
    for (const c of view.impact.clients) {
      const to = await this.#contactFor(c);
      const row = { client: c.client, short: c.short, to: to ? `${to.name}${to.role ? `, ${to.role}` : ""}` : null, status: "not sent", emailId: null, reason: null };
      if (to && typeof mailer?.send === "function") {
        try {
          const record = await mailer.send({ agentKey, to: to.contact, cc: to.cc, kind: "rfo", workflowId: room.missionId ?? null, ...rfoEmail(model, c, { to, link: base ? `${base}${view.links.rfo}${c.id ? `?client=${encodeURIComponent(c.id)}` : ""}` : null }) });
          Object.assign(row, { status: record?.status ?? "sent", emailId: record?.id ?? null, reason: record?.reason ?? null });
        } catch (error) {
          Object.assign(row, { status: "failed", reason: clip(error.message, 160) });
        }
      } else row.reason = !to ? "No representative on file" : "Email is not set up (Admin › Communications)";
      recipients.push(row);
    }
    Object.assign(room.rfo, { approvedBy: PEOPLE.manager.name, sentAt: iso(at), sentBy: by, recipients });
    await this.#complete(room, "rfo", at, { by: by ?? PEOPLE.rania.name, auto: false });
    await this.#save();
    this.#emit();
    return { rfo: room.rfo, view: this.#viewOf(room) };
  }

  #nextClaimId(at) {
    const yy = dohaDay(at).slice(2, 4);
    const taken = [...this.#records((r) => r.claims().items.map((c) => c.id), []), ...[...this.#rooms.values()].map((r) => r.claim?.id).filter(Boolean)];
    const max = taken.filter((x) => String(x).startsWith(`DC-${yy}-`)).reduce((m, x) => Math.max(m, Number(String(x).split("-")[2]) || 0), 0);
    return `DC-${yy}-${String(max + 1).padStart(3, "0")}`;
  }

  /** Raises the damage claim against the contractor that cut the cable (after the repair, with its costs). */
  async raiseClaim(id, { by = null } = {}) {
    const room = this.#need(id);
    if (room.kind !== "cut") throw fail(409, "A damage claim follows a cable cut by a third party");
    if (room.status === "active") throw fail(409, "The damage claim is raised once the repair is done and its costs are known");
    if (!room.claim) {
      const view = this.#viewOf(room);
      const at = repNow(room, this.#now());
      room.claim = claimModel(view, { id: this.#nextClaimId(at), raisedAt: iso(at), by });
      pushEvent(room, { at, real: this.#now(), who: PEOPLE.basel, tone: "info", text: `Damage claim ${room.claim.id} raised against ${room.claim.contractor} for ${qar(room.claim.claimQar)}: repair ${qar(room.claim.repairQar)}, service credits ${qar(room.claim.creditsQar)}, investigation ${qar(room.claim.investigationQar)}.` });
      await this.#save();
      this.#emit();
    }
    return { claim: room.claim, href: `/api/noc/warroom/${encodeURIComponent(room.id)}/claim` };
  }

  /** The damage claims the war rooms raised, in QNBN's claims format (qnbn.claims()), to show with QNBN's own. */
  claims({ status = "" } = {}) {
    const items = [...this.#rooms.values()]
      .filter((r) => r.claim?.record && (!status || String(r.claim.record.status).toLowerCase() === String(status).toLowerCase()))
      .map((r) => r.claim.record)
      .sort((a, b) => String(b.raisedAt).localeCompare(String(a.raisedAt)));
    const byStatus = {};
    for (const c of items) byStatus[c.status] = (byStatus[c.status] ?? 0) + 1;
    return { total: items.length, claimedQar: items.reduce((s, c) => s + c.claimQar, 0), recoveredQar: items.reduce((s, c) => s + (c.recoveredQar ?? 0), 0), openQar: items.filter((c) => !c.outcome).reduce((s, c) => s + c.claimQar, 0), byStatus, items };
  }

  /** The reason-for-outage report's content (a war room's, or a past major incident's from QNBN's records). */
  async rfoData(id, { client = null, trace = false } = {}) {
    const room = this.#find(id);
    if (room) {
      const evidence = await this.#evidence(room, this.#snapshot(), { trace });
      return rfoModel(this.#viewOf(room, evidence), { client, summary: room.rfo?.summary ?? null, trace: evidence.trace });
    }
    const mi = this.#incidents().find((x) => x.id === id);
    if (!mi) throw fail(404, `No major incident ${clip(id, 40)}`);
    let traceData = null;
    if (trace && mi.segment) {
      const otdr = await this.#otdrModule();
      if (typeof otdr?.traceFor === "function") {
        try {
          traceData = compactTrace(await otdr.traceFor(mi.segment, { state: this.#snapshot() }));
        } catch {
          traceData = null;
        }
      }
    }
    const jobs = this.#records((r) => r.jobs({ days: 120 }), []).filter((j) => j.incident === mi.id);
    return rfoFromRecords(mi, { tickets: this.#ticketsOf(mi.id), jobs, permit: this.#permits().find((p) => p.id === mi.permit) ?? null, client, trace: traceData });
  }
  async rfoDocument(id, { client = null } = {}) {
    return rfoHtml(await this.rfoData(id, { client, trace: true }));
  }
  async claimDocument(id) {
    const room = this.#need(id);
    if (room.kind !== "cut") throw fail(409, "A damage claim follows a cable cut by a third party");
    return claimHtml(room.claim ?? claimModel(this.#viewOf(room), { id: null, raisedAt: null, draft: true }));
  }

  /** For the AI's query_network tool: the war rooms open now (or one), with what answers "where are we". */
  async aiView(args = {}, ctx = {}) {
    const id = String(args.id ?? args.search ?? "").trim().toUpperCase();
    const cite = (x) => (typeof ctx.cite === "function" ? ctx.cite(x) : null);
    if (id) {
      const v = await this.get(id).catch(() => null);
      if (!v) return { error: `No major incident ${clip(id, 30)}. Ask for the war room without an ID to see the open ones.` };
      if (v.history) return { output: { ref: cite({ label: `QNBN NOC · Major incident ${v.id}`, title: `${v.id} · ${clip(v.title, 90)}`, detail: `restored ${whenOf(v.restoredAt)} · ${v.durationMin ? lasted(v.durationMin) : ""} · RFO ${v.rfo.number}` }), incident: v }, rows: 1, args: v.id };
      return warroomAnswer(v, cite);
    }
    const list = await this.list();
    const ref = cite({ label: "QNBN NOC · War room", title: list.active.length ? `${plural(list.active.length, "major incident")} open now` : "No major incident open", detail: list.active.map((a) => `${a.mi ?? a.id} · ${a.stage?.label ?? a.status}`).join(" · ") || `${plural(list.recent.length, "recent incident")} restored` });
    const views = [];
    for (const a of list.active.slice(0, 3)) views.push(await this.get(a.id));
    const first = views[0] ? warroomAnswer(views[0], cite) : null;
    return { output: { ref, open: views.map((v) => incidentFacts(v)), recent: list.recent.slice(0, 5).map((r) => ({ id: r.mi ?? r.id, title: r.title, restored: whenOf(r.restoredAt), rfo: r.rfo?.number ?? null })) }, rows: views.length, visuals: first?.visuals ?? [], args: "open now" };
  }
  async aiRfo(args = {}, ctx = {}) {
    const cite = (x) => (typeof ctx.cite === "function" ? ctx.cite(x) : null);
    let id = String(args.id ?? args.search ?? "").trim().toUpperCase();
    if (!id) {
      const list = await this.list();
      id = list.recent[0]?.mi ?? list.recent[0]?.id ?? list.active[0]?.id ?? "";
      if (!id) return { error: "No major incident on record yet." };
    }
    const client = args.client ? (CLIENTS.find((c) => [c.id, c.short, c.name].some((x) => x.toLowerCase() === String(args.client).toLowerCase()))?.id ?? null) : null;
    const m = await this.rfoData(id, { client }).catch(() => null);
    if (!m) return { error: `No reason-for-outage report for ${clip(id, 30)}.` };
    const ref = cite({ label: `QNBN NOC · RFO ${m.number}`, title: `${m.number} · ${clip(m.title, 90)}`, detail: `${m.status === "draft" ? "draft" : `sent ${whenOf(m.sentAt)}`} · ${lasted(m.durationMin)} · ${plural(m.clients.length, "client")} · ${qar(m.totals.creditsQar)} credits` });
    return {
      output: { ref, number: m.number, incident: m.ref, status: m.status, title: m.title, summary: m.summary, detected: whenOf(m.openedAt), serviceBack: m.serviceAt ? `${whenOf(m.serviceAt)} (${lasted(m.serviceMin)} after detection)` : m.serviceMin === 0 ? "no outage: every circuit on its diverse route" : "not yet", restored: whenOf(m.restoredAt), duration: lasted(m.durationMin), rootCause: m.rootCause, clients: m.clients.map((c) => ({ client: c.client, downCircuits: c.downCircuits, reroutedCircuits: c.reroutedCircuits, outage: c.outageMin ? lasted(c.outageMin) : "none", creditQar: c.creditQar })), creditsQar: m.totals.creditsQar, corrective: m.actions.corrective, preventive: m.actions.preventive, signedOffBy: m.signOff.approver, link: `/api/noc/warroom/${encodeURIComponent(id)}/rfo` },
      rows: m.clients.length,
      visuals: [
        kpiTiles(`RFO ${m.number}`, [
          { label: "Outage", value: lasted(m.durationMin), tone: m.durationMin > 240 ? "warn" : "ok", hint: `restored ${clockOf(m.restoredAt)}` },
          { label: "Clients affected", value: m.clients.length, tone: "info" },
          { label: "Circuits down", value: m.totals.down, tone: m.totals.down ? "bad" : "ok", hint: `${m.totals.rerouted} on their diverse route` },
          { label: "Service credits", value: m.totals.creditsQar, format: "qar", tone: m.totals.creditsQar ? "bad" : "ok" },
        ]),
        { type: "table", title: `${m.number}: impact and credits by client`, columns: [{ name: "Client", type: "string" }, { name: "Down", type: "int" }, { name: "Rerouted", type: "int" }, { name: "OutageMin", type: "int" }, { name: "CreditQar", type: "int" }], rows: m.clients.map((c) => ({ Client: c.short ?? c.client, Down: c.downCircuits, Rerouted: c.reroutedCircuits, OutageMin: Math.round(c.outageMin ?? 0), CreditQar: c.creditQar })), formats: { CreditQar: "qar" } },
      ].filter(Boolean),
      args: m.number,
    };
  }
}

function incidentFacts(v) {
  return { id: v.mi ?? v.id, war: v.id, title: v.title, severity: v.severity, status: v.status, detected: whenOf(v.openedAt), elapsed: lasted(v.elapsedMin), stage: v.stage ? `${v.stage.index} of ${v.stage.total}: ${v.stage.label}` : v.status, eta: v.eta ? whenOf(v.eta) : null, cable: v.segment?.id ?? v.site?.id ?? null, breakKm: v.km, manhole: v.facts.manhole?.manhole ?? null, permit: v.facts.permit ? `${v.facts.permit.id} (${v.facts.permit.holder})` : null, contractor: v.facts.contractor, circuitsDown: v.impact.totals.down, circuitsRerouted: v.impact.totals.rerouted, clients: v.impact.clients.map((c) => `${c.short}: ${c.down} down, ${c.rerouted} on diverse route`), fiveGSitesOffAir: v.impact.cells.offAir, homes: v.impact.homes, creditsNowQar: v.credits.now, creditsAtEtaQar: v.credits.atEta, creditsCapQar: v.credits.cap, nextCreditStep: v.credits.next ? `${whenOf(v.credits.next.at)}: ${v.credits.next.circuit} (${v.credits.next.client}) ${Math.round(v.credits.next.share * 100)}%` : null, splicing: v.splicing ? `${v.splicing.done} of ${v.splicing.total} fibres` : null, crews: v.crews.map((c) => `${c.role}: ${c.name} · ${c.status}`), nextClientUpdate: v.comms.nextUpdateAt ? whenOf(v.comms.nextUpdateAt) : null, updatesSent: v.comms.updates.length, craNotified: v.comms.cra.length > 0, agentsRunningIt: v.autopilot.on, mission: v.mission?.id ?? null };
}
function warroomAnswer(v, cite) {
  const ref = cite({ label: `QNBN NOC · War room ${v.mi ?? v.id}`, title: `${v.mi ?? v.id} · ${clip(v.title, 90)}`, detail: [v.stage ? `stage ${v.stage.index}/${v.stage.total} ${v.stage.label}` : v.status, v.eta ? `ETA ${clockOf(v.eta)}` : null, `${v.impact.totals.down} down · ${v.impact.totals.rerouted} rerouted`, `credits ${qar(v.credits.now)} now, ${qar(v.credits.atEta)} at ETA`].filter(Boolean).join(" · ") });
  return {
    output: { ref, incident: incidentFacts(v) },
    rows: v.impact.circuits.length,
    visuals: [
      kpiTiles(`${v.mi ?? v.id} · ${v.label}`, [
        { label: "Stage", value: v.stage ? `${v.stage.index}/${v.stage.total} ${v.stage.label}` : "Restored", tone: v.status === "active" ? "warn" : "ok" },
        { label: "Restoration ETA", value: v.eta ? clockOf(v.eta) : "–", tone: "info", hint: v.status === "active" && v.etaInMin != null ? `in ${lasted(v.etaInMin)}` : null },
        { label: "Circuits down", value: v.impact.totals.down, tone: v.impact.totals.down ? "bad" : "ok", hint: `${v.impact.totals.rerouted} on their diverse route` },
        { label: "Clients", value: v.impact.totals.clients, tone: "info" },
        { label: "Credits at ETA", value: v.credits.atEta, format: "qar", tone: v.credits.atEta ? "bad" : "ok", hint: `${qar(v.credits.cap)} at stake at ${percentText(SLA.credits.at(-1)[1])}` },
        { label: "5G sites off air", value: v.impact.cells.offAir, tone: v.impact.cells.offAir ? "warn" : "ok" },
      ]),
      v.map,
      timelineOf(`${v.mi ?? v.id}: the runbook stage by stage`, v.stages.filter((s) => s.at || s.projectedAt).map((s) => ({ id: s.key, label: s.label, detail: [s.owner?.name, s.at ? (s.durationMin != null ? `${lasted(s.durationMin)}${s.targetMin ? ` (target ${lasted(s.targetMin)})` : ""}` : null) : "expected"].filter(Boolean).join(" · "), start: s.at ?? s.projectedAt, tone: s.at ? (s.late ? "warn" : "ok") : "info", kind: "stage" })), { now: v.clock.repNow }),
      { type: "table", title: `${v.mi ?? v.id}: circuits by restoration priority`, columns: [{ name: "Circuit", type: "string" }, { name: "Client", type: "string" }, { name: "Priority", type: "string" }, { name: "State", type: "string" }, { name: "Sla", type: "string" }, { name: "CreditNowQar", type: "int" }], rows: v.impact.circuits.map((c) => ({ Circuit: c.id, Client: c.short, Priority: PRIORITY_GROUPS.find((g) => g.key === c.group)?.label ?? c.group, State: STATE_TEXT[c.state] ?? c.state, Sla: c.slaLabel, CreditNowQar: c.creditNow })), formats: { CreditNowQar: "qar" } },
    ].filter(Boolean),
    args: v.mi ?? v.id,
  };
}

export const warRoom = new WarRoom();
