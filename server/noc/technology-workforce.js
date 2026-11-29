// The CTO's tab run with the AI workforce (Network today › Technology & resilience): who in the AI workforce reduces each
// network risk, the engineering work the agents carry (predictive work orders, change requests checked, acceptance tests,
// alarms triaged, outage reports, dig permits) with the engineers' hours they give back, the field partners the agents
// manage, the decisions waiting for the CTO with the business case an agent prepared, the fixes made before a failure, the
// controls on the agents and security in brief. Pure functions over the records and the other modules' outputs (the tests
// pass fixtures); technology.js reads the live modules and passes them in.
import { NETWORK } from "../network-twin.js";
import { TELECOM } from "../industry-telecom.js";

const MIN = 60_000;
const H = 3_600_000;
const DAY = 86_400_000;
const OFFSET = 3 * H;
const ms = (v) => (typeof v === "number" ? v : v ? Date.parse(v) : NaN);
const round = (v, d = 0) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);
const sum = (list, f = (x) => x) => list.reduce((s, x) => s + (Number(f(x)) || 0), 0);
const mean = (list) => (list.length ? sum(list) / list.length : null);
const median = (list) => {
  if (!list.length) return null;
  const s = [...list].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const clip = (text, max) => {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const qar = (n) => `QAR ${Math.round(n ?? 0).toLocaleString("en-US")}`;
const plural = (n, word, many = `${word}s`) => `${Number(n).toLocaleString("en-US")} ${n === 1 ? word : many}`;
const andList = (list) => (list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list.at(-1)}` : (list[0] ?? ""));
const SEGMENT = Object.assign(Object.create(null), Object.fromEntries(NETWORK.segments.map((s) => [s.id, s])));
const SITE = Object.assign(Object.create(null), Object.fromEntries(NETWORK.sites.map((s) => [s.id, s])));
const CLOSURE = Object.assign(Object.create(null), Object.fromEntries(NETWORK.closures.map((c) => [c.id, c])));
/** The start of the Doha day a moment falls in. */
export const dohaMidnightOf = (t) => Math.floor((t + OFFSET) / DAY) * DAY - OFFSET;
const dayText = (t) => (Number.isFinite(t) ? new Date(t).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Qatar" }) : "–");
/** "7 Oct 2028": a date that may be months away. */
const dateText = (t) => (Number.isFinite(t) ? new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Qatar" }) : "–");

// ---------- the AI workforce, as the CTO's tab shows it ----------
const SPEC = Object.fromEntries((TELECOM.specialists ?? []).map((s) => [s.ref, s]));
/** An agent of the QNBN workforce by its role key (concierge, frontoffice…) or a specialist's ref (aya, ziad…): name, title and face. */
export function agentOf(ref) {
  const core = TELECOM.agents?.[ref];
  if (core) return { key: ref, ref, name: core.name, title: core.title, portrait: `/agents/${ref}.webp` };
  const sp = SPEC[ref];
  if (sp) return { key: `x_${ref}`, ref, name: sp.name, title: sp.title, portrait: sp.portrait ?? null };
  return null;
}
const nameOf = (ref) => agentOf(ref)?.name ?? ref;

/**
 * Who in the AI workforce takes each network risk driver down, and with whom: the story the tab tells before anything
 * starts, and the playbook (cto.mitigate) that starts it as a mission.
 */
export const MITIGATIONS = Object.freeze({
  fibre: { label: "Re-splice the degrading fibres", steps: [["aya", "confirms which fibres are degrading from the OTDR trends"], ["ziad", "books Gulf FiberWorks over A2A for the next window"], ["rania", "tells the clients on the cable"]], partners: ["Gulf FiberWorks"], people: ["Duty NOC manager"], customers: "The clients on the cable" },
  spof: { label: "Offer the diverse routes", steps: [["frontoffice", "designs the diverse route for the most exposed circuit"], ["finance", "prices it from the CRA-approved tariff"], ["lina", "offers it to the client"]], partners: [], people: ["Key account manager"], customers: "The client on the exposed circuit" },
  ageing: { label: "Plan the closure re-entries", steps: [["aya", "ranks the oldest closures by the circuits they carry"], ["ziad", "books Gulf FiberWorks for the re-entries over A2A"], ["finance", "prices the programme"]], partners: ["Gulf FiberWorks"], people: ["Duty NOC manager"], customers: null },
  digging: { label: "Protect the trunks from the digging", steps: [["basel", "checks each permit with Ashghal's agent over A2A"], ["basel", "asks Ashghal's engineer for hand-digging near the duct"], ["transport", "sends a field engineer to watch the closest works"]], partners: ["Ashghal"], people: ["Duty field engineer"], customers: null },
  plant: { label: "Fix the central office plant", steps: [["aya", "reads the plant's trend models"], ["ziad", "books Gulf MEP Services and checks the mains with Kahramaa's agent"], ["operations", "watches the work in its window"]], partners: ["Gulf MEP Services", "Kahramaa"], people: ["Central office facilities"], customers: null },
  cyber: { label: "Contain the open alerts", steps: [["it", "contains each alert with the SOC"], ["it", "files the NCSA report where one is due"]], partners: [], people: ["SOC shift lead", "Duty NOC manager"], customers: null },
});

/** A driver's mitigation as the tab shows it: the story, the cast and the playbook that hands it to the AI workforce. */
export function mitigationOf(driver) {
  const m = MITIGATIONS[driver.id];
  if (!m) return null;
  const agents = [...new Set(m.steps.map(([ref]) => ref))].map(agentOf).filter(Boolean);
  return {
    label: m.label,
    story: m.steps.map(([ref, does]) => ({ agent: ref, name: nameOf(ref), does })),
    cast: { agents, partners: m.partners, people: m.people, customers: m.customers },
    quiet: !(driver.score > 0),
    playbook: { id: "cto.mitigate", args: { driver: driver.id }, label: m.label },
    context: { kind: "network-risk", id: driver.id, label: m.label },
  };
}

/**
 * The CTO's playbooks (server/noc/technology-playbooks.js builds their missions): the words on their buttons, who does
 * what, and the agents who take part. Kept here so the tab's quick actions and the playbooks say the same thing.
 */
export const CTO_PLAYBOOKS = Object.freeze({
  "cto.risk-review": { label: "Run the weekly network risk review", describe: "Aya reads the risk index and what drives it, Amira prices the exposure, Basel asks Ashghal's agent about the digging and Ziad asks Gulf FiberWorks' about the crews over A2A, the duty NOC manager agrees the week's actions and Rania sends the review", agents: ["aya", "finance", "basel", "ziad", "operations", "rania"] },
  "cto.top5-fixes": { label: "Plan the fixes for the top five risks", describe: "Aya ranks the five biggest risks, each goes to the agent who fixes it (Ziad and Gulf FiberWorks, Basel and Ashghal, Lina, Sam), Amira prices the plan, the duty NOC manager approves it and the key account manager is told", agents: ["aya", "ziad", "basel", "lina", "it", "finance", "operations"] },
  "cto.capex-case": { label: "Prepare the capex case for a cable", describe: "Aya measures the cable's fill and growth, Lina the orders and the operators' plans on it, Reem the build options, Basel asks Ashghal's agent about the permits and Ziad Gulf FiberWorks' for a price over A2A, and Amira writes the business case for the CTO", agents: ["aya", "lina", "frontoffice", "basel", "ziad", "finance"] },
  "cto.mitigate": { label: "Hand the risk to the AI workforce", describe: "The agents who take that driver down work it with QNBN's people, its partners' agents and the clients concerned", agents: ["aya", "ziad", "rania", "basel", "frontoffice", "lina", "finance", "transport", "operations", "it"] },
  "cto.approve-build": { label: "Approve the build", describe: "Approved by the CTO: Ziad sends procurement the purchase order and books the contractor over A2A, Reem plans the build, Basel handles the permits with Ashghal's agent and Rania tells the clients concerned", agents: ["finance", "ziad", "frontoffice", "basel", "rania"] },
  "cto.prevent": { label: "Fix it before it fails", describe: "Aya confirms the trend, Ziad books the crew (Gulf FiberWorks over A2A, or Gulf MEP Services), the duty NOC manager approves the window and Rania tells the clients on it", agents: ["aya", "ziad", "operations", "rania", "basel", "transport"] },
  "cto.partner-review": { label: "Send the partner its scorecard", describe: "Ziad sends the partner its month's scorecard (over A2A to Gulf FiberWorks' dispatch agent), Karim agrees where the crews wait, and the contract owner in procurement is copied", agents: ["ziad", "transport", "finance"] },
  "cto.control-review": { label: "Run the weekly control review", describe: "Amira gathers the week's approvals, holds and stops, Sam checks nothing ran outside its limits, the duty NOC manager signs it off and the record goes to regulatory affairs", agents: ["finance", "it", "operations"] },
});

/** The quick actions at the top of the CTO's tab: the review, the top five fixes and the capex case for the hottest cable. */
export function quickActions({ cable = null } = {}) {
  const action = (id, args, context) => ({ id, label: CTO_PLAYBOOKS[id].label, describe: CTO_PLAYBOOKS[id].describe, agents: CTO_PLAYBOOKS[id].agents.map(agentOf).filter(Boolean), args, context });
  return [
    action("cto.risk-review", {}, { kind: "cto", id: "risk-review", label: "Weekly network risk review" }),
    action("cto.top5-fixes", {}, { kind: "cto", id: "top5-fixes", label: "Fixes for the top five risks" }),
    ...(cable ? [{ ...action("cto.capex-case", { cable }, { kind: "capex", id: cable, label: `Capex case for ${cable}` }), label: `Prepare the capex case for ${cable}` }] : []),
  ];
}

// ---------- the periods ----------
/** This week (the seven Doha days to now, today included) and this month (the thirty). */
export function periodsAt(now) {
  const today = dohaMidnightOf(now);
  return {
    week: { id: "week", label: "This week", days: 7, from: today - 6 * DAY, to: now },
    month: { id: "month", label: "This month", days: 30, from: today - 29 * DAY, to: now },
  };
}

// ---------- the engineering work the AI workforce carries ----------
/** The engineer's time each piece of work takes by hand (minutes): what the agents give back when they carry it. */
export const WORK_MINUTES = Object.freeze({ predictive: 150, change: 45, acceptance: 90, alarm: 1.5, rfo: 240, report: 60, permit: 30 });
export const WORK_BASIS = Object.freeze([
  "A predictive work order: 2.5 hours of an engineer's time (read the trend, raise the change, book the crew, send the notices).",
  "A change request checked: 45 minutes (both paths of every critical circuit, the other works that night, the freezes, the notice and the window).",
  "An acceptance test: 1.5 hours (read both directions at 1310 and 1550 nm against QNBN's rule, write the certificate, chase any re-splice).",
  "An alarm: 1.5 minutes to look at, acknowledge and tie to its cause; the agents hand people the root causes only.",
  "A reason-for-outage report: 4 hours; an incident report: 1 hour.",
  "A dig permit: 30 minutes to lay it over the route drawings and call the holder when it is close.",
]);
const PREDICTIVE_CODES = new Set(["splice", "olt"]);
const PREDICTIVE_NAME = /predict|before it (breaks|fails)|degrading|taking in water|fixed before|preventive|re-splice|re-entr/i;
const PREDICTIVE_KINDS = new Set(["prediction", "network-risk"]);
/** Whether a mission is predictive maintenance: a runbook that acts before a failure, or a CTO playbook that does. */
export const isPredictiveMission = (w) => PREDICTIVE_KINDS.has(w?.data?.context?.kind) || PREDICTIVE_NAME.test(w?.data?.scenario?.name ?? w?.title ?? w?.label ?? "");
/** A dig permit is flagged when its works come within 15 m of a duct or Ashghal rates it high risk. */
export const permitFlagged = (p) => Number(p.distanceM ?? 99) <= 15 || Number(p.risk ?? 0) >= 0.7;

/**
 * The work, as dated events (each with the engineer's minutes it saves): `changes` (the Change Advisory Board's requests
 * with `conflicts`, a Map of how many conflicts each had when it was raised), `missions` (the workflows), `alarmDays`
 * ({ at, raw, groups, incidents }), `acceptance` ({ at }: tests run), `handovers` ({ at }: connections handed over),
 * `incidents` (major incidents with `rfoSentAt`), `reports` (outage tickets with `restoredAt`) and `permits`.
 */
export function workEvents({ changes = [], conflicts = new Map(), missions = [], alarmDays = [], acceptance = [], handovers = [], incidents = [], reports = [], permits = [], now = Date.now() } = {}) {
  const out = [];
  const push = (row, kind, at, n = 1, minutes = 0) => {
    const t = ms(at);
    if (Number.isFinite(t) && t <= now && n > 0) out.push({ row, kind, at: t, n, minutes });
  };
  for (const c of changes) {
    push("changes", "checked", c.raisedAt, 1, WORK_MINUTES.change);
    push("changes", "conflicts", c.raisedAt, conflicts.get(c.id) ?? 0);
    if (PREDICTIVE_CODES.has(c.code)) {
      push("predictive", "raised", c.raisedAt, 1, WORK_MINUTES.predictive);
      if (c.status !== "Cancelled") push("predictive", "completed", c.end, 1);
    }
  }
  for (const w of missions) {
    if (!isPredictiveMission(w)) continue;
    push("predictive", "raised", w.createdAt, 1, WORK_MINUTES.predictive);
    if (w.status === "completed") push("predictive", "completed", w.updatedAt, 1);
  }
  for (const d of alarmDays) {
    push("alarms", "raw", d.at, d.raw, Math.max(0, d.raw - d.groups) * WORK_MINUTES.alarm);
    push("alarms", "groups", d.at, d.groups);
    push("alarms", "incidents", d.at, d.incidents ?? 0);
  }
  for (const a of acceptance) push("acceptance", "run", a.at, 1, WORK_MINUTES.acceptance);
  for (const o of handovers) push("acceptance", "handed", o.at, 1);
  for (const mi of incidents) push("reports", "rfo", mi.rfoSentAt, 1, WORK_MINUTES.rfo);
  for (const t of reports) push("reports", "report", t.restoredAt, 1, WORK_MINUTES.report);
  for (const p of permits) {
    push("permits", "checked", p.startsAt, 1, WORK_MINUTES.permit);
    if (permitFlagged(p)) push("permits", "flagged", p.startsAt, 1);
  }
  return out;
}

/** The six kinds of engineering work, who in the AI workforce carries each and what its figures are. */
export const WORK_ROWS = Object.freeze([
  { id: "predictive", label: "Predictive work orders", agents: ["aya", "ziad"], partners: ["Gulf FiberWorks", "Gulf MEP Services"], figures: [["raised", "raised"], ["completed", "completed"]], what: "Aya raises a work order when a trend says a splice, a closure or a line card is going; Ziad books the crew for the window." },
  { id: "changes", label: "Change requests checked", agents: ["aya", "operations"], partners: [], figures: [["checked", "checked"], ["conflicts", "conflicts caught"]], what: "Every change request is checked against both paths of the critical circuits, the other works that night, the freezes, the notice and the window before the CAB sees it." },
  { id: "acceptance", label: "Acceptance tests run", agents: ["frontoffice"], partners: ["Gulf FiberWorks"], figures: [["run", "run"], ["handed", "connections handed over"]], what: "Reem reads every fibre in both directions at 1310 and 1550 nm against QNBN's rule and issues the certificate." },
  { id: "alarms", label: "Alarms triaged", agents: ["operations", "aya"], partners: [], figures: [["raw", "alarms"], ["groups", "root causes"]], noise: true, what: "Yousef and Aya tie every alarm to its cause by topology: what shares a cable or a site is one root cause, and people see only those." },
  { id: "reports", label: "Outage reports drafted", agents: ["rania", "finance"], partners: [], figures: [["rfo", "reason-for-outage"], ["report", "incident reports"]], what: "Rania drafts each report from the ticket, the field job and the OTDR trace; Amira adds the service credits." },
  { id: "permits", label: "Dig permits checked", agents: ["basel"], partners: ["Ashghal"], figures: [["checked", "checked"], ["flagged", "close to a duct"]], what: "Basel checks each new dig permit against QNBN's routes with Ashghal's agent and flags those within 15 m of a duct." },
]);

/**
 * The engineering work the AI workforce carried this week and this month: per kind, its figures and the engineers' hours
 * it gave back; the totals (with the full-time engineers they make), the hours week by week for five weeks, and the basis.
 */
export function engineeringWork(events, { now = Date.now() } = {}) {
  const periods = periodsAt(now);
  const inPeriod = (e, p) => e.at >= p.from && e.at <= p.to;
  const rows = WORK_ROWS.map((r) => {
    const period = (p) => {
      const list = events.filter((e) => e.row === r.id && inPeriod(e, p));
      const n = (kind) => sum(list.filter((e) => e.kind === kind), (e) => e.n);
      const figures = r.figures.map(([kind, label]) => ({ kind, label, value: n(kind) }));
      const out = { figures, hours: round(sum(list, (e) => e.minutes) / 60, 1) };
      if (r.noise) {
        const raw = n("raw");
        out.noiseRemovedPct = raw ? round(((raw - n("groups")) / raw) * 100, 1) : 0;
        out.incidents = n("incidents");
      }
      return out;
    };
    return { id: r.id, label: r.label, what: r.what, agents: r.agents.map(agentOf).filter(Boolean), partners: r.partners, week: period(periods.week), month: period(periods.month) };
  });
  const total = (key) => round(sum(rows, (r) => r[key].hours), 1);
  const today = dohaMidnightOf(now);
  const weeks = Array.from({ length: 5 }, (_, k) => {
    const to = k === 0 ? now : today + DAY - k * 7 * DAY - 1;
    const from = today - 6 * DAY - k * 7 * DAY;
    return { from: new Date(from).toISOString(), label: dayText(from), hours: round(sum(events.filter((e) => e.at >= from && e.at <= to), (e) => e.minutes) / 60, 1) };
  }).reverse();
  const monthHours = total("month");
  return {
    periods: { week: { label: periods.week.label, from: new Date(periods.week.from).toISOString() }, month: { label: periods.month.label, from: new Date(periods.month.from).toISOString() } },
    rows,
    totals: { week: { hours: total("week") }, month: { hours: monthHours, engineers: round(monthHours / 192, 1) } },
    weeks,
    basis: WORK_BASIS,
    playbook: { id: "cto.risk-review", args: {}, label: CTO_PLAYBOOKS["cto.risk-review"].label },
    context: { kind: "cto", id: "risk-review", label: "Weekly network risk review" },
  };
}

/**
 * How many conflicts each change request had when it was raised: the requests the calendar knew by then for the nights
 * around it, checked as they stood then (a notice sent later is not yet sent). `detect` is the change calendar's
 * detectConflicts; `freezes` the change freezes over the period.
 */
export function conflictsAtRaise(changes, { detect, freezes = [], from = -Infinity } = {}) {
  const out = new Map();
  if (typeof detect !== "function") return out;
  for (const c of changes) {
    const raisedAt = ms(c.raisedAt);
    if (!(raisedAt >= from)) continue;
    const near = changes.filter((x) => x.id !== c.id && ms(x.raisedAt) <= raisedAt && Math.abs(ms(x.start) - ms(c.start)) <= 2 * DAY);
    const asThen = (x) => ({ ...x, notifiedAt: ms(x.notifiedAt) <= raisedAt ? x.notifiedAt : null, status: x.moved ? "Approved" : x.status });
    try {
      const found = detect([asThen(c), ...near.map(asThen)], { freezes, now: raisedAt }).filter((k) => k.items?.includes(c.id));
      out.set(c.id, found.length);
    } catch {
      out.set(c.id, 0);
    }
  }
  return out;
}

/**
 * The alarms of each Doha day (the last `days`, today so far included): the trickle of an ordinary day and the storm of
 * every major incident that day, tied to their causes. `trickleOf`, `stormOf` and `correlate` are the alarm console's
 * own; `incidents` are { id, at, kind, target, km }. Full days are kept in `cache` (a Map) once worked out.
 */
export function alarmDays({ now = Date.now(), days = 35, trickleOf, stormOf, correlate, incidents = [], cache = null } = {}) {
  const out = [];
  if (typeof trickleOf !== "function" || typeof correlate !== "function") return out;
  const today = dohaMidnightOf(now);
  for (let k = 0; k < days; k++) {
    const from = today - k * DAY;
    const to = Math.min(now, from + DAY);
    if (to <= from) continue;
    const mine = incidents.filter((i) => ms(i.at) >= from && ms(i.at) < to);
    const key = `${from}|${mine.map((i) => i.id).join(",")}`;
    const full = to === from + DAY;
    let day = full ? cache?.get(key) : null;
    if (!day) {
      const alarms = [...trickleOf(from, to, null), ...(typeof stormOf === "function" ? mine.flatMap((i) => stormOf(i, null)).filter((a) => ms(a.at) < to) : [])];
      const groups = correlate(alarms, null);
      day = { at: from, raw: alarms.length, groups: groups.length, incidents: groups.filter((g) => g.incident).length };
      if (full) cache?.set(key, day);
    }
    out.push(day);
  }
  return out;
}

// ---------- the field partners, managed by the AI workforce ----------
/** The partners whose crews work QNBN's field jobs: splicing, civil works and the central offices' power and cooling. */
export const PARTNER_IDS = Object.freeze(["VND-GFW", "VND-AWC", "VND-AKC", "VND-GMS"]);
const PARTNER_ROLE = { "VND-GFW": "Splicing and restoration", "VND-AWC": "Civil works and ducts", "VND-AKC": "Civil works in the north", "VND-GMS": "Power and cooling in the central offices" };

/**
 * Each field partner's performance from QNBN's field jobs, this week and this month: jobs (repairs and works), arrival on
 * time against its contract's response time, the average time to site, the repair time on site, the repairs inside their
 * SLA, the spend at its rates and the work orders open now; who in the AI workforce coordinates it and its A2A exchanges.
 */
export function fieldPartners({ vendors = [], jobs = [], tickets = [], exchanges = [], now = Date.now() } = {}) {
  const periods = periodsAt(now);
  const ticket = new Map(tickets.map((t) => [t.id, t]));
  const rows = [];
  for (const v of vendors) {
    if (!PARTNER_IDS.includes(v.id) || !v.crews?.length) continue;
    const mine = jobs.filter((j) => v.crews.includes(j.crew) && ms(j.dispatchedAt) <= now);
    if (!mine.length) continue;
    const period = (p) => {
      const list = mine.filter((j) => ms(j.dispatchedAt) >= p.from && ms(j.dispatchedAt) <= p.to);
      const repairs = list.filter((j) => j.kind === "repair");
      const timed = (repairs.length ? repairs : list).filter((j) => Number.isFinite(j.travelMin) && Number.isFinite(ms(j.arrivedAt)) && ms(j.arrivedAt) <= now);
      const fixed = repairs.filter((j) => j.status === "done" && Number.isFinite(j.workMin));
      const tracked = repairs.map((j) => ticket.get(j.ticket)).filter((t) => t?.status === "resolved" && t.outage && !t.excused);
      const done = list.filter((j) => j.status === "done" && Number.isFinite(j.workMin));
      return {
        jobs: list.length,
        repairs: repairs.length,
        works: list.length - repairs.length,
        onTimePct: timed.length ? round((100 * timed.filter((j) => j.travelMin <= v.responseMin).length) / timed.length, 1) : null,
        avgToSiteMin: timed.length ? Math.round(mean(timed.map((j) => j.travelMin))) : null,
        repairH: fixed.length ? round(median(fixed.map((j) => j.workMin / 60)), 1) : null,
        withinSlaPct: tracked.length ? round((100 * tracked.filter((t) => !t.breach).length) / tracked.length, 1) : null,
        spendQar: Math.round(sum(done, (j) => (v.callOut ?? 0) + ((v.hourly ?? 0) * j.workMin) / 60)),
      };
    };
    const open = mine.filter((j) => j.status !== "done").sort((a, b) => ms(b.dispatchedAt) - ms(a.dispatchedAt));
    const a2aWeek = v.a2a ? exchanges.filter((e) => e.partner === v.a2a && ms(e.at) >= periods.week.from && ms(e.at) <= now).length : 0;
    const coordinators = [agentOf("transport"), agentOf("ziad")].filter(Boolean);
    // Where the crews arrived late this month (repairs past the contract's response time), worst first.
    const late = new Map();
    for (const j of mine.filter((x) => x.kind === "repair" && ms(x.dispatchedAt) >= periods.month.from && Number.isFinite(x.travelMin) && x.travelMin > v.responseMin)) late.set(j.region ?? "elsewhere", (late.get(j.region ?? "elsewhere") ?? 0) + 1);
    rows.push({
      id: v.id,
      name: v.name,
      role: PARTNER_ROLE[v.id] ?? v.category,
      status: v.status,
      contractMin: v.responseMin,
      contract: v.contract?.id ?? null,
      a2a: Boolean(v.a2a),
      a2aWeek,
      via: v.a2a ? `Karim and Ziad work with ${v.name}'s dispatch agent over A2A` : `Karim dispatches by phone and email; Ziad books the work and raises the work orders`,
      coordinators,
      week: period(periods.week),
      month: period(periods.month),
      open: open.length,
      openJobs: open.slice(0, 3).map((j) => ({ id: j.id, type: j.type, region: j.region, status: j.status, since: new Date(ms(j.dispatchedAt)).toISOString(), segment: j.segment ?? null })),
      lateRegions: [...late.entries()].sort((a, b) => b[1] - a[1]).map(([region, count]) => ({ region, count })),
      contacts: v.contacts?.filter((c) => c.directory).map((c) => c.directory) ?? [],
      playbook: { id: "cto.partner-review", args: { partner: v.id }, label: `Send ${v.name} its scorecard` },
      context: { kind: "partner", id: v.id, label: `${v.name}'s scorecard` },
    });
  }
  const month = rows.map((r) => r.month);
  const weightedOnTime = sum(month, (m) => (m.onTimePct ?? 0) * m.repairs) / Math.max(1, sum(month.filter((m) => m.onTimePct != null), (m) => m.repairs));
  return {
    rows,
    totals: { jobsMonth: sum(month, (m) => m.jobs), jobsWeek: sum(rows, (r) => r.week.jobs), onTimePct: rows.length ? round(weightedOnTime, 1) : null, open: sum(rows, (r) => r.open), spendMonthQar: sum(month, (m) => m.spendQar), a2aWeek: sum(rows, (r) => r.a2aWeek) },
    coordinators: [agentOf("transport"), agentOf("ziad")].filter(Boolean),
    basis: "From QNBN's field jobs: arrival on time against each contract's response time (repairs), time to site and repair time on site, spend at the framework rates.",
  };
}

// ---------- the decisions for the CTO ----------
const monthsText = (m) => (m == null ? "beyond 10 years" : m < 1 ? "within a month" : `${Math.round(m)} month${Math.round(m) === 1 ? "" : "s"}`);
const outageText = (min) => (min == null ? "–" : min >= 120 ? `${round(min / 60, 1)} h` : min >= 1 ? `${Math.round(min)} min` : `${Math.round(min * 60)} s`);

/**
 * The capex upgrades (Network planning › Capacity: a hot cable with its recommended upgrade) and the diverse routes
 * (Network planning › Resilience: an exposed circuit with its proposed fix) that wait for the CTO, each with the business
 * case Amira prepared: the capex, the revenue at risk without it, the payback and the lead time. Approving one starts
 * cto.approve-build.
 */
export function ctoDecisions({ capacity = [], resilience = [], limit = 3 } = {}) {
  const preparedBy = agentOf("finance");
  const cap = capacity
    .filter((c) => c?.upgrade?.capexQar > 0)
    .slice(0, limit)
    .map((c) => {
      const u = c.upgrade;
      const atRisk = (u.pipelineQar ?? 0) + (u.plansQar ?? 0) || (u.firstYearQar ?? 0);
      const id = `capacity:${c.id}`;
      const label = `Relieve ${c.id}`;
      return {
        id,
        kind: "capacity",
        ref: c.id,
        title: `${c.id} · ${c.fromName ?? SITE[c.from]?.name ?? c.from} ↔ ${c.toName ?? SITE[c.to]?.name ?? c.to}`,
        action: u.title,
        what: u.option === "blow" ? `a new 288-fibre cable blown into a spare sub-duct of ${c.id}` : `a new duct route and 288-fibre cable alongside ${c.id}`,
        why: c.reasons?.[0] ?? u.note ?? null,
        capexQar: u.capexQar,
        revenueAtRiskQar: Math.round(atRisk),
        paybackMonths: u.paybackMonths ?? null,
        leadTime: u.leadTime ?? null,
        startBy: u.startBy ?? null,
        startNow: Boolean(u.startNow),
        enabled3yQar: u.enabled3yQar ?? null,
        urgency: u.startNow ? "Start now" : u.startBy ? `Start by ${dateText(ms(u.startBy))}` : null,
        case: [
          `Capex ${qar(u.capexQar)}: ${String(u.title ?? "").replace(/^./, (x) => x.toLowerCase())}.`,
          u.orders || u.plannedSites ? `${plural(u.orders ?? 0, "order")} and ${plural(u.plannedSites ?? 0, "planned 5G site")} ride the cable: ${qar(atRisk)} of business waits on its fibres.` : `${qar(atRisk)} of first-year sales on the new fibres.`,
          `Pays back in ${monthsText(u.paybackMonths)} on the cable's own revenue per fibre${u.enabled3yQar ? `, ${qar(u.enabled3yQar)} over three years` : ""}.`,
          u.leadTime ? `${u.leadTime}${u.startNow ? ": start now to be ready before it fills." : u.startBy ? `: start by ${dateText(ms(u.startBy))}.` : "."}` : null,
        ].filter(Boolean),
        preparedBy,
        with: [agentOf("aya"), agentOf("lina")].filter(Boolean),
        playbook: { id: "cto.approve-build", args: { kind: "capacity", id: c.id }, label: "Approve the build" },
        context: { kind: "decision", id, label },
      };
    });
  const div = resilience
    .filter((x) => x?.fix?.found && x.fix.recommended?.capex?.totalQar > 0)
    .slice(0, limit)
    .map(({ row, fix }) => {
      const pick = fix.recommended;
      const capex = pick.capex.totalQar;
      const monthly = Number(row.monthlyQar) || 0;
      const id = `diverse:${row.id}`;
      const label = `Diverse route for ${row.id}`;
      const shared = (row.risks ?? []).filter((r) => r.severity > 0).map((r) => r.label).slice(0, 2);
      return {
        id,
        kind: "diverse",
        ref: row.id,
        title: `${row.id} · ${row.client}`,
        action: `${pick.label} route`,
        what: `a ${String(pick.label ?? "diverse").toLowerCase()} route for ${row.id} (${row.client})`,
        why: shared.length ? andList(shared) : "Single point of failure",
        capexQar: capex,
        revenueAtRiskQar: Math.round(monthly * 12),
        paybackMonths: monthly ? Math.ceil(capex / monthly) : null,
        leadTime: pick.leadTime?.label ?? null,
        startBy: null,
        startNow: row.criticality === "critical",
        outageBeforeMin: fix.before?.outageMinYear ?? null,
        outageAfterMin: fix.after?.outageMinYear ?? null,
        urgency: row.criticality === "critical" ? "Critical circuit" : null,
        case: [
          `Capex ${qar(capex)}: a ${String(pick.label ?? "diverse").toLowerCase()} route${pick.newBuild?.length ? ` with ${round(sum(pick.newBuild, (b) => b.km), 2)} km of new lead-in` : " on existing cables"}${pick.leadTime?.label ? `, ${pick.leadTime.label.split(":")[0]}` : ""}.`,
          monthly ? `${row.client}'s ${row.criticality ?? ""} circuit brings ${qar(monthly)} a month: ${qar(monthly * 12)} a year rides on ${shared.length ? andList(shared).toLowerCase() : "one path"}.` : null,
          fix.before && fix.after ? `Expected outage from ${outageText(fix.before.outageMinYear)} to ${outageText(fix.after.outageMinYear)} a year.` : null,
          monthly ? `Pays back in ${monthsText(Math.ceil(capex / monthly))} if ${row.client} takes the diverse route at the tariff (a second connection).` : null,
        ].filter(Boolean),
        preparedBy,
        with: [agentOf("frontoffice"), agentOf("lina")].filter(Boolean),
        playbook: { id: "cto.approve-build", args: { kind: "diverse", id: row.id }, label: "Approve the build" },
        context: { kind: "decision", id, label },
      };
    });
  const items = [...cap, ...div];
  return { items, totals: { count: items.length, capexQar: sum(items, (x) => x.capexQar), revenueAtRiskQar: sum(items, (x) => x.revenueAtRiskQar) }, preparedBy };
}

// ---------- fixes before they fail ----------
/** The clients, services and revenue a cable carries that a failure on it would take down (from the services' paths). */
export function impactFromServices(services, segmentId) {
  if (!segmentId) return null;
  const hit = services.filter((s) => s.status === "active" && s.path?.includes(segmentId));
  const down = hit.filter((s) => !(s.protection?.length && !s.protection.includes(segmentId)));
  return impactOfList(down, hit.length - down.length);
}
/** The same for a central office's plant: the services that end there (the clients' equipment in its halls). */
export function impactAtSite(services, siteId) {
  if (!siteId) return null;
  const hit = services.filter((s) => s.status === "active" && (s.aEnd === siteId || s.bEnd === siteId));
  return impactOfList(hit, 0);
}
function impactOfList(down, rerouted) {
  const by = new Map();
  for (const s of down) {
    const key = s.client ?? s.clientName;
    const x = by.get(key) ?? { id: s.client ?? null, name: s.clientName ?? s.client, mrc: 0 };
    x.mrc += Number(s.mrc) || 0;
    by.set(key, x);
  }
  const ranked = [...by.values()].sort((a, b) => b.mrc - a.mrc);
  return { services: down.length, rerouted, critical: down.filter((s) => s.criticality === "critical").length, clients: by.size, names: ranked.slice(0, 4).map((c) => c.name), clientIds: ranked.slice(0, 6).map((c) => c.id).filter(Boolean), monthlyQar: Math.round(sum(down, (s) => s.mrc)) };
}
/** The cable (or central office) a predicted failure sits on. */
export function placeOf(item) {
  const e = item.entity ?? {};
  if (e.kind === "segment" && SEGMENT[e.id]) return { segment: e.id, site: null };
  if (e.kind === "closure" && CLOSURE[e.id]) return { segment: CLOSURE[e.id].segment, site: null };
  const text = `${item.asset ?? ""} ${item.title ?? ""}`;
  const seg = NETWORK.segments.find((s) => text.includes(s.id));
  if (seg) return { segment: seg.id, site: null };
  const co = NETWORK.sites.filter((s) => s.kind === "co").find((s) => text.includes(s.name.replace(/ CO$/, "")));
  return { segment: null, site: co?.id ?? (["crac", "plant"].includes(e.kind) ? "CO-WB" : null) };
}

/**
 * Each predicted failure with what the AI workforce is doing about it (the mission behind it and where it stands) and the
 * client impact avoided by fixing it first: the clients and services a failure would take down and their monthly
 * charges. `impactOf(place)` gives the impact ({ segment } or { site }); `missionOf(id)` a mission's summary.
 */
export function fixesBeforeFailure({ items = [], impactOf = () => null, missionOf = () => null, limit = 8 } = {}) {
  const list = items.slice(0, limit).map((x) => {
    const place = placeOf(x);
    const impact = impactOf(place);
    const mission = x.missionId ? missionOf(x.missionId) : null;
    const state = mission?.status === "completed" ? "fixed" : x.state === "work order raised" || mission ? "in hand" : "predicted";
    return {
      id: x.id,
      kind: x.kind,
      asset: x.asset ?? null,
      title: x.title,
      source: x.source,
      daysToFailure: x.daysToFailure,
      probability: x.probability,
      window: x.window ?? null,
      vendor: x.vendor ?? null,
      recommendation: x.recommendation ?? null,
      jobCostQar: x.jobCostQar ?? null,
      costAvoidedQar: x.costAvoidedQar ?? null,
      segment: place.segment,
      site: place.site,
      impact,
      state,
      missionId: x.missionId ?? null,
      mission,
      playbook: { id: "cto.prevent", args: { prediction: x.id, label: clip(x.title, 90) }, label: "Fix it before it fails" },
      context: { kind: "prediction", id: x.id, label: clip(x.title, 90) },
    };
  });
  return {
    items: list,
    totals: {
      predicted: list.length,
      inHand: list.filter((x) => x.state !== "predicted").length,
      avoidedQar: Math.round(sum(list, (x) => x.costAvoidedQar)),
      clients: new Set(list.flatMap((x) => x.impact?.names ?? [])).size,
      services: sum(list, (x) => x.impact?.services ?? 0),
      monthlyQar: Math.round(sum(list, (x) => x.impact?.monthlyQar ?? 0)),
    },
  };
}

// ---------- control of the AI workforce ----------
/** What each operation means at QNBN, in plain words (Access management's operations are shared with the other editions). */
const OP_WORDS = {
  "email.send": "Email clients, partners and colleagues",
  "whatsapp.send": "Send WhatsApp messages",
  "sms.send": "Send text messages",
  "call.outbound": "Phone engineers, contractors and clients",
  "partner.request": "Work with partners' agents over A2A",
  "crm.write": "Record the work on the client's case",
  "handoff.start": "Hand work to colleagues",
  "po.request": "Raise purchase orders",
  "po.approve": "Approve spend",
  "booking.change": "Change orders and appointments",
  "charge.post": "Post charges to a client's bill",
  "fee.waive": "Apply service credits and waivers",
  "rate.change": "Discount a quote",
  "bms.control": "Change central office power and cooling settings",
  "guest.read": "Read clients' records",
  "finance.read": "See the finance data",
  "hr.data": "Use the rosters",
};
// The operations the CTO reads first (money and the network), then the channels.
const OP_ORDER = ["po.approve", "po.request", "fee.waive", "bms.control", "partner.request", "call.outbound", "email.send", "crm.write", "handoff.start", "sms.send", "whatsapp.send", "booking.change", "charge.post", "rate.change", "finance.read", "hr.data", "guest.read"];
const LEVEL = { autonomous: "Acts on its own within its limits", supervised: "Asks a person before it acts", advisory: "Only advises: people act" };
const limitWords = (op, limit) => (limit == null ? "" : op === "rate.change" ? ` up to ${limit}%` : ` up to ${qar(limit)}`);
const aboveWords = (op, limit) => (op === "rate.change" ? `above ${limit}%` : `above ${qar(limit)}`);

/**
 * The controls on the AI workforce, in operational terms: what each agent may do alone and what needs a person (with its
 * limits, and the organisation's guardrails on top), the approvals people gave this week, the holds and stops, whether
 * autonomy is paused, and the audit trail. `agents` are Access management's profiles ({ key, name, title, ops, autonomy }),
 * `requests` its approval requests, `events` its enforcement log, `ledger` and `policies` the guardrails'.
 */
export function workforceControl({ agents = [], requests = [], events = [], ledger = [], policies = [], halted = null, now = Date.now() } = {}) {
  const from = periodsAt(now).week.from;
  const inWeek = (t) => Number.isFinite(ms(t)) && ms(t) >= from && ms(t) <= now;
  const active = policies.filter((p) => p.enabled !== false);
  const team = agents.map((a) => {
    const ops = a.ops ?? {};
    const alone = [];
    const person = [];
    for (const op of OP_ORDER) {
      const e = ops[op];
      if (!e || !OP_WORDS[op]) continue;
      if (e.mode === "allow") {
        alone.push(`${OP_WORDS[op]}${limitWords(op, e.limit)}`);
        if (e.limit != null) person.push(`${OP_WORDS[op]} ${aboveWords(op, e.limit)}`);
      } else if (e.mode === "ask") person.push(OP_WORDS[op]);
    }
    // The guardrails that apply to this agent's operations: always a person, or never an agent.
    const guard = active
      .filter((p) => p.effect !== "redact" && (!(p.scope?.agents ?? []).length || p.scope.agents.includes(a.key)) && (p.scope?.ops ?? []).some((op) => ops[op]?.mode && ops[op].mode !== "deny"))
      .map((p) => ({ name: p.name, effect: p.effect }));
    return {
      key: a.key,
      name: a.name,
      title: a.title,
      portrait: a.portrait ?? null,
      level: LEVEL[a.autonomy] ?? LEVEL.autonomous,
      alone: alone.slice(0, 5),
      person: [...person, ...guard.filter((g) => g.effect === "ask").map((g) => g.name)].slice(0, 4),
      never: guard.filter((g) => g.effect === "deny").map((g) => g.name).slice(0, 2),
      waiting: requests.filter((r) => r.status === "pending" && r.agent === a.key).length,
    };
  });
  const decided = requests.filter((r) => ["approved", "declined"].includes(r.status) && inWeek(r.decidedAt));
  const approved = decided.filter((r) => r.status === "approved");
  const minutes = decided.map((r) => (ms(r.decidedAt) - ms(r.at)) / MIN).filter((m) => Number.isFinite(m) && m >= 0);
  const people = [...new Set(decided.map((r) => r.decidedBy).filter(Boolean))];
  const weekLedger = ledger.filter((e) => inWeek(e.at));
  const weekEvents = events.filter((e) => inWeek(e.at));
  const audit = [
    ...decided.map((r) => ({ at: r.decidedAt, text: `${r.decidedBy ?? "A person"} ${r.status === "approved" ? "approved" : "declined"}: ${r.agentName ?? r.agent} asked to ${clip(r.what, 110)}${r.amount != null ? ` (${qar(r.amount)})` : ""}`, tone: r.status === "approved" ? "ok" : "warn" })),
    ...weekEvents.filter((e) => e.outcome === "blocked").map((e) => ({ at: e.at, text: `Stopped by policy: ${e.agentName ?? e.agent} may not ${clip(e.what, 110)}`, tone: "bad" })),
    ...weekLedger.filter((e) => e.mode === "deny" || e.mode === "redact" || e.kind === "halt").map((e) => ({ at: e.at, text: e.kind === "halt" ? `Autonomy paused by ${e.by ?? "a person"}` : `${e.policy?.name ?? "A guardrail"}: ${e.mode === "redact" ? "data held back" : "stopped"}${e.what ? ` (${clip(e.what, 90)})` : ""}`, tone: e.mode === "deny" ? "bad" : "info" })),
  ].sort((a, b) => ms(b.at) - ms(a.at));
  return {
    agents: team,
    week: {
      approvals: approved.length,
      declined: decided.filter((r) => r.status === "declined").length,
      waiting: requests.filter((r) => r.status === "pending").length,
      medianMinutes: minutes.length ? Math.round(median(minutes)) : null,
      people: people.slice(0, 4),
      holds: weekLedger.filter((e) => e.mode === "ask" && e.kind !== "halt").length + weekEvents.filter((e) => e.outcome === "asked").length,
      stops: weekLedger.filter((e) => e.mode === "deny").length + weekEvents.filter((e) => e.outcome === "blocked").length,
      redacted: weekLedger.filter((e) => e.mode === "redact").length,
    },
    paused: halted ? { by: halted.by ?? "a person", at: halted.at ?? null, reason: halted.reason ?? null } : null,
    guardrails: active.map((p) => ({ name: p.name, text: p.text ?? p.name, effect: p.effect === "deny" ? "Never an agent" : p.effect === "redact" ? "Data held back" : "A person decides" })).slice(0, 6),
    audit: { week: decided.length + weekEvents.length + weekLedger.length, latest: audit.slice(0, 6) },
    playbook: { id: "cto.control-review", args: {}, label: CTO_PLAYBOOKS["cto.control-review"].label },
    context: { kind: "cto", id: "control-review", label: "Weekly control review" },
  };
}

// ---------- security, in brief ----------
// Product names stay on the NOC's Security tab: the CTO reads what the SOC did.
const PLAIN = [
  [/Microsoft Sentinel automation|Sentinel automation/g, "Automated containment"],
  [/Entra ID Protection/g, "Identity protection"],
  [/Defender for IoT/g, "OT monitoring"],
  [/Defender for (Cloud|Endpoint)/g, "Server protection"],
  [/Microsoft Purview/g, "Data protection"],
  [/Microsoft Sentinel|Sentinel/g, "the SOC"],
  [/Microsoft /g, ""],
];
export const plainSecurity = (text) => PLAIN.reduce((t, [re, to]) => t.replace(re, to), String(text ?? ""));

/** The Security tab in a few figures for the CTO: threats contained by Sam with the SOC, the time to contain and the NCSA reports. */
export function securityBrief(view) {
  const s = view?.summary;
  if (!s) return null;
  const contained = s.contained24h ?? 0;
  const closed = s.closed24h ?? 0;
  const dealt = (view.alerts ?? []).filter((a) => !a.open && (a.domain === "cyber" || a.domain === "ot")).sort((a, b) => ms(b.doneAt ?? b.at) - ms(a.doneAt ?? a.at));
  return {
    contained,
    closed,
    dealtWith: contained + closed,
    open: s.open ?? 0,
    waiting: s.waiting ?? 0,
    mttcMin: s.mttcMin ?? null,
    decisionMin: s.decisionMin ?? null,
    byPeople: s.byPeople ?? 0,
    ncsaReported: s.ncsaReported ?? 0,
    ncsaDue: s.ncsaDue ?? 0,
    plantIssues: s.plant ?? 0,
    headline: `Sam and the SOC dealt with ${plural(contained + closed, "threat")} in 24 hours (${contained} contained, ${closed} closed after triage), first containment in ${s.mttcMin ?? "–"} min on average · ${plural(s.ncsaReported ?? 0, "NCSA report")} filed${s.ncsaDue ? `, ${s.ncsaDue} due` : ""}`,
    agent: agentOf("it"),
    playbook: { id: "cto.mitigate", args: { driver: "cyber" }, label: MITIGATIONS.cyber.label },
    context: { kind: "network-risk", id: "cyber", label: MITIGATIONS.cyber.label },
    top: dealt.slice(0, 3).map((a) => ({ id: a.id, title: plainSecurity(a.title), severity: a.severity, severityLabel: a.severityLabel ?? a.severity, outcome: clip(plainSecurity(a.outcome ?? a.statusLabel), 140), at: a.doneAt ?? a.at })),
  };
}
