// The AI shift handover of QNBN's NOC (Telecommunications edition): written at 07:00 and 19:00 Doha (the 12-hour day and
// night shifts) and on demand, from the live records: the shift window and the duty NOC managers (outgoing → incoming,
// on QNBN's four-crew rota), the headline, the open incidents and their next actions, the tickets about to miss their
// repair deadline (the client's SLA or R6's 24 working hours), the risks (degrading fibres and digging near the trunks
// from the network twin, the central offices' plant), the next shift's planned works and changes, the crews on duty and
// standby, the approvals waiting for a person, and notes. The AI writes the narrative (chatJson); without it a narrative
// of the same shape is written by rules. Each handover is emailed to the incoming duty manager and sent to them in Teams
// (both degrade gracefully; their wording: Admin › Messages), kept (the last 30) and acknowledged by the incoming
// manager; its print view is QNBN-branded.
import { EventEmitter } from "node:events";
import { NETWORK, networkTwin } from "../network-twin.js";
import { qnbn } from "../qnbn.js";
import { CLIENTS, DAY, H, SLA, addWorkingHours, dohaDay, dohaMidnight, STAFF_REACH } from "../qnbn-data.js";
import { TELECOM } from "../industry-telecom.js";
import { chatJson } from "../azure.js";
import { config } from "../config.js";
import { defineMessages, line, paragraphs, templates } from "../message-wording.js";
import { fill } from "../settings.js";
import { readJson, writeQueue } from "../store.js";
import { nocFile } from "./files.js";
import { changeCalendar, dohaDate, dohaTime, windowLabel } from "./changes.js";

const OFFSET = 3 * H;
const MAX_KEPT = 30;
const byId = (list) => Object.assign(Object.create(null), Object.fromEntries(list.map((x) => [x.id, x])));
const SITE = byId(NETWORK.sites);
const SEGMENT = byId(NETWORK.segments);
const CLIENT = byId(CLIENTS);
const PACK = Object.assign(Object.create(null), Object.fromEntries(TELECOM.contacts.map((c) => [c.key, c])));
const LONG = new Set(NETWORK.segments.filter((s) => ["trunk", "long-haul"].includes(s.tier)).map((s) => s.id));
const clip = (text, max) => {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const plural = (n, word, many = `${word}s`) => `${Number(n).toLocaleString("en-US")} ${n === 1 ? word : many}`;
const fail = (status, message) => Object.assign(new Error(message), { status });
const iso = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);
const ms = (v) => (typeof v === "number" ? v : v ? Date.parse(v) : NaN);
const hoursOf = (t) => ((((t + OFFSET) % DAY) + DAY) % DAY) / H;
const pad = (n) => String(n).padStart(2, "0");
const firstName = (name) => String(name ?? "").replace(/^(Eng\.|Dr\.)\s+/, "").split(" ")[0];
/** "in 2 h 10 min" / "40 min late". */
function dueText(at, now) {
  const m = Math.round((at - now) / 60_000);
  const a = Math.abs(m);
  const text = a < 60 ? `${a} min` : `${Math.floor(a / 60)} h${a % 60 ? ` ${a % 60} min` : ""}`;
  return m >= 0 ? `in ${text}` : `${text} late`;
}

// ---------- the duty rota ----------
/** The first day shift of crew A's cycle: from it the rota repeats every eight days. */
export const ROTA_ANCHOR = "2026-11-24";
export const ROTA_PATTERN = "Four crews on 12-hour shifts (07:00–19:00 and 19:00–07:00): two days, two nights, four days off";
export const SLOTS = [7, 19];
// The duty NOC managers of the four crews: crew A's is the console's duty NOC manager (her own mailbox and Teams).
export const DUTY_MANAGERS = [
  { crew: "A", key: "c_noc_manager", name: PACK.c_noc_manager?.name ?? "Mariam Al-Sulaiti", role: "Duty NOC Manager · crew A", email: STAFF_REACH.c_noc_manager || "mariam.alsulaiti@qnbn.example", upn: STAFF_REACH.c_noc_manager || null },
  { crew: "B", key: "noc_duty_b", name: "Eng. Abdulrahman Al-Mannai", role: "Duty NOC Manager · crew B", email: "abdulrahman.almannai@qnbn.example", upn: null },
  { crew: "C", key: "noc_duty_c", name: "Aisha Al-Khulaifi", role: "Duty NOC Manager · crew C", email: "aisha.alkhulaifi@qnbn.example", upn: null },
  { crew: "D", key: "noc_duty_d", name: "Suresh Pillai", role: "Duty NOC Manager · crew D", email: "suresh.pillai@qnbn.example", upn: null },
];
// Who else is on duty or on call (the edition's people), whatever the crew.
const ROSTER = [
  { key: "c_duty_engineer", duty: "Duty field engineer", day: "On duty", night: "On call", note: "North and Lusail · about 40 minutes to Lusail out of hours" },
  { key: "c_standby_engineer", duty: "Standby field engineer", day: "Standby", night: "Standby", note: "Based in Al Wakrah · about 55 minutes to Lusail" },
  { key: "c_splicing_lead", duty: "Splicing crews (Gulf FiberWorks)", day: "On call", night: "On call", note: "24/7 call-out · two crews splice a 288-fibre cable in about 6 hours, the priority fibres first in about 70 minutes" },
  { key: "c_mep_contractor", duty: "Generators, UPS and cooling", day: "On call", night: "On call", note: "Gulf MEP Services 24/7 desk · portable generators in Al Rayyan and Al Wakrah" },
  { key: "c_co_facilities", duty: "Central office facilities", day: "On site", night: "On call", note: "Power, cooling and escorted access in the six central offices" },
  { key: "c_soc_analyst", duty: "SOC shift lead", day: "On duty", night: "On duty", note: "Security operations centre" },
];
/** Who is on duty or on call in a day or night shift (the duty and standby engineers, the contractors, the SOC). */
export const onCallRoster = (kind = "day") => ROSTER.map((r) => ({ key: r.key, name: PACK[r.key]?.name ?? r.duty, organisation: PACK[r.key]?.organisation ?? null, duty: r.duty, status: r[kind] ?? r.day, note: r.note }));
const cycleIndex = (day) => {
  const n = Math.round((dohaMidnight(day) - dohaMidnight(ROTA_ANCHOR)) / DAY);
  return ((n % 8) + 8) % 8;
};
/** The duty managers of a day's day shift and of its night shift (the one that starts at 19:00 that day). */
export function crewsOn(day) {
  const c = Math.floor(cycleIndex(day) / 2);
  return { day: DUTY_MANAGERS[c], night: DUTY_MANAGERS[(c + 3) % 4] };
}
/** The shift a moment falls in: { kind, label, date, start, end, manager }. */
export function shiftAt(t) {
  const h = hoursOf(t);
  const today = dohaDay(t);
  if (h >= SLOTS[0] && h < SLOTS[1]) {
    const start = dohaMidnight(today) + SLOTS[0] * H;
    return { kind: "day", label: "Day shift", date: today, start, end: start + 12 * H, manager: crewsOn(today).day };
  }
  const date = h >= SLOTS[1] ? today : dohaDay(t - DAY);
  const start = dohaMidnight(date) + SLOTS[1] * H;
  return { kind: "night", label: "Night shift", date, start, end: start + 12 * H, manager: crewsOn(date).night };
}
const slotKey = (at) => `${dohaDay(at)}T${pad(Math.round(hoursOf(at)))}`;
/** The handover that has just happened (at the start of the shift a moment is in). */
export function slotAt(t) {
  const incoming = shiftAt(t);
  return { at: incoming.start, key: slotKey(incoming.start), outgoing: shiftAt(incoming.start - 60_000), incoming };
}
/** The next handover (at the end of the shift a moment is in). */
export function nextSlot(t) {
  const outgoing = shiftAt(t);
  return { at: outgoing.end, key: slotKey(outgoing.end), outgoing, incoming: shiftAt(outgoing.end) };
}
/** The next `count` scheduled runs (07:00 and 19:00 Doha), strictly after `t`. */
export function nextRuns(t, count = 2) {
  const first = shiftAt(t).end;
  return Array.from({ length: count }, (_, i) => {
    const at = first + i * 12 * H;
    return { at: iso(at), key: slotKey(at), label: `${dohaDate(at)} ${dohaTime(at)}`, incoming: shiftAt(at).manager.name, outgoing: shiftAt(at - 60_000).manager.name };
  });
}
const shiftView = (s) => ({ kind: s.kind, label: s.label, date: s.date, start: iso(s.start), end: iso(s.end), window: windowLabel(s.start, s.end), crew: s.manager.crew, manager: { name: s.manager.name, role: s.manager.role, key: s.manager.key } });
const slotLabel = (slot) => `${dohaTime(slot.at)} handover · ${dohaDate(slot.at)}`;

// ---------- what the handover says: the facts ----------
const lowerFirst = (text) => (/^[A-Z]{2}/.test(String(text ?? "")) ? String(text) : `${String(text ?? "").charAt(0).toLowerCase()}${String(text ?? "").slice(1)}`);
const ridingOn = (segment) => NETWORK.circuits.filter((c) => c.path.includes(segment));
const clientShort = (name) => CLIENTS.find((c) => c.name === name)?.short ?? name;
// What the runbook does next, by the kind of fault on the twin.
const NEXT_STEP = {
  cut: (i) => `${i.missionId ? `Runbook ${i.missionId} running: ` : ""}splicing crew at the break on ${i.target} (${i.km} km): the priority fibres first (about 70 minutes), then the rest, a bidirectional OTDR test before closing; Rania's client updates every 30 minutes`,
  degrade: (i) => `Book a splicing crew for the maintenance window on ${i.target} (${i.km} km) and watch the OTDR loss trend every hour; planned-works notices to the clients on the cable`,
  dig: (i) => `Basel to keep the works stopped with the contractor and Ashghal${i.permit ? ` (permit ${i.permit})` : ""}; the duty engineer marks the duct at ${i.km} km`,
  water: (i) => `Re-enter and reseal ${i.target} in the next maintenance window (pump out the manhole first) before the fibres fail`,
  power: (i, sensors) => `Gulf MEP Services to ${SITE[i.target]?.name ?? i.target} with a portable generator; batteries at ${sensors[i.target]?.battery ?? "?"}%: shed the non-critical load below 40%`,
};
const SEVERITY = { critical: 4, high: 3, medium: 2, low: 1 };

/** A field job's state now (the records keep its planned times; a job on a ticket that is closed is done). */
function jobState(j, now, openTickets) {
  if (j.ticket && !openTickets.has(j.ticket)) return "done";
  if (ms(j.completedAt) <= now) return "done";
  if (ms(j.arrivedAt) <= now) return "on site";
  return "travelling";
}

/**
 * The facts of a handover at `now` for `slot` (default: the next one, from the shift under way to the next), from the
 * network twin (`twin`: view() and live()), QNBN's records (`records`: tickets, incidents, permits, jobs, qos), the next
 * shift's works (`works`: { items, conflicts, freezes } from the change calendar), the approvals waiting for a person and
 * the missions running. Pure apart from what it reads: tests give it fixtures.
 */
export function handoverFacts({ now = Date.now(), slot = null, twin = networkTwin, records = qnbn, works = null, approvals = [], missions = [] } = {}) {
  const s = slot ?? nextSlot(now);
  const view = twin.view();
  const sensors = twin.live?.()?.sensors ?? {};
  const until = s.incoming.end;
  const open = (records.tickets?.({ status: "open", limit: 400 })?.items ?? []).filter((t) => ms(t.openedAt) <= now);
  const openIds = new Set(open.map((t) => t.id));
  const jobs = (records.jobs?.({ days: 3 }) ?? []).filter((j) => ms(j.dispatchedAt) <= now).map((j) => ({ ...j, state: jobState(j, now, openIds) }));
  const jobOf = (ticketId) => jobs.filter((j) => j.ticket === ticketId && j.state !== "done").sort((a, b) => ms(b.dispatchedAt) - ms(a.dispatchedAt))[0] ?? null;
  const majors = (records.incidents?.() ?? []).filter((i) => i.status === "open");

  // Open incidents: the twin's faults (with QNBN's major incident and its runbook), then the P1/P2 faults in the queue.
  const twinIncidents = (view.incidents ?? [])
    .filter((i) => i.status !== "resolved")
    .map((i) => {
      const mi = majors.find((m) => m.twinId === i.id);
      const down = i.impact?.down?.length ?? 0;
      const rerouted = i.impact?.rerouted?.length ?? 0;
      const riding = SEGMENT[i.target] ? ridingOn(i.target).length : 0;
      const impact = i.kind === "cut" ? `${plural(down, "circuit")} down, ${plural(rerouted, "circuit")} on their diverse route${i.impact?.clients?.length ? ` (${i.impact.clients.slice(0, 4).map(clientShort).join(", ")}${i.impact.clients.length > 4 ? "…" : ""})` : ""}` : i.kind === "power" ? `${SITE[i.target]?.name ?? i.target} on batteries at ${sensors[i.target]?.battery ?? "?"}%` : i.kind === "water" ? "Fibres in the closure fail within days if it is not resealed" : `${plural(riding, "circuit")} on the cable would go down if it breaks`;
      return { id: i.id, ref: mi?.id ?? i.id, source: "twin", kind: i.kind, label: i.label, title: i.title, target: i.target, where: SEGMENT[i.target]?.name ?? SITE[i.target]?.name ?? i.target, since: i.at, clock: i.clock ?? null, missionId: i.missionId ?? mi?.missionId ?? null, tickets: mi?.tickets?.length ?? 0, severity: ["cut", "power"].includes(i.kind) ? "critical" : i.kind === "dig" ? "high" : "medium", impact, next: NEXT_STEP[i.kind]?.(i, sensors) ?? "Yousef follows the runbook" };
    });
  const rank = { P1: 0, P2: 1, P3: 2, P4: 3 };
  const faults = open
    .filter((t) => ["P1", "P2"].includes(t.priority) && t.outage && !t.incident)
    .sort((a, b) => rank[a.priority] - rank[b.priority] || ms(a.frtDueAt) - ms(b.frtDueAt))
    .slice(0, 8)
    .map((t) => {
      const job = jobOf(t.id);
      const next = job ? (job.state === "on site" ? `${job.crew} on site since ${dohaTime(ms(job.arrivedAt))} (${lowerFirst(job.type)})${t.expectedRestoreAt ? `; restoration expected by ${dohaTime(ms(t.expectedRestoreAt))}` : ""}` : `${job.crew} on the way (dispatched ${dohaTime(ms(job.dispatchedAt))}, about ${job.travelMin ?? 40} minutes)`) : `Karim to dispatch the duty field engineer (${PACK.c_duty_engineer?.name ?? "on call"})`;
      return { id: t.id, ref: t.id, source: "ticket", kind: "fault", label: `${t.priority} fault`, title: t.title, target: t.segment ?? null, where: t.segment ? (SEGMENT[t.segment]?.name ?? t.segment) : (t.region ?? null), client: CLIENT[t.client]?.short ?? t.clientName ?? t.client, since: t.openedAt, severity: t.priority === "P1" ? "high" : "medium", dueAt: t.frtDueAt, impact: `${t.clientName ?? t.client} · ${t.slaProfile ?? "Standard"} SLA, repair due ${dueText(ms(t.frtDueAt), now)}`, next, job: job ? { id: job.id, crew: job.crew, state: job.state } : null };
    });

  // Repair deadlines in the incoming shift: the client's SLA (frtDueAt) and R6 (24 working hours), whichever comes first.
  const deadlines = open
    .filter((t) => t.outage && !t.excused)
    .map((t) => {
      const sla = ms(t.frtDueAt);
      const r6 = addWorkingHours(ms(t.openedAt), SLA.frtWorkingHours);
      const first = Math.min(sla, r6);
      const expected = ms(t.expectedRestoreAt);
      return { id: t.id, priority: t.priority, client: CLIENT[t.client]?.short ?? t.clientName ?? t.client, title: t.title, profile: t.slaProfile ?? "Standard", slaDueAt: iso(sla), r6DueAt: iso(r6), dueAt: iso(first), due: dueText(first, now), late: first < now, expectedRestoreAt: Number.isFinite(expected) ? iso(expected) : null, status: first < now ? "late" : Number.isFinite(expected) && expected > first ? "likely to miss" : "on track", crew: jobOf(t.id)?.crew ?? null };
    })
    .filter((d) => ms(d.dueAt) <= until)
    .sort((a, b) => ms(a.dueAt) - ms(b.dueAt))
    .slice(0, 10);

  // Risks: degrading fibres and digging near the trunks (the twin and the permit register), closures and the plant.
  const risks = [];
  for (const seg of view.segments ?? []) {
    const v = sensors[seg.id] ?? {};
    if (seg.status === "degraded") risks.push({ kind: "fibre", severity: "high", title: `${seg.id} losing light at ${seg.faultKm} km`, detail: `${seg.name}: ${v.lossDbPerKm ?? "rising"} dB/km and rising; ${plural(seg.circuits ?? 0, "circuit")} at risk (${seg.critical ?? 0} critical) if it breaks`, action: "book a splicing crew for the next maintenance window and send the planned-works notices", target: seg.id });
    else if (seg.status === "at_risk") risks.push({ kind: "dig", severity: "high", title: `Excavation next to ${seg.id}`, detail: `DAS vibration ${v.das ?? "high"} on ${seg.name}${seg.faultKm != null ? ` at ${seg.faultKm} km` : ""}; ${plural(seg.circuits ?? 0, "circuit")} on the cable`, action: "Basel keeps the works stopped and the duty engineer marks the duct", target: seg.id });
    else if (LONG.has(seg.id) && v.lossDbPerKm >= 0.27) risks.push({ kind: "fibre", severity: "medium", title: `${seg.id} loss trending up`, detail: `${v.lossDbPerKm} dB/km on ${seg.name} (typical 0.21–0.26 dB/km)`, action: "watch the OTDR trend every hour and book a crew if it passes 0.30 dB/km", target: seg.id });
  }
  for (const c of (view.closures ?? []).filter((x) => x.status === "water")) risks.push({ kind: "water", severity: "medium", title: `Water in splice closure ${c.id}`, detail: `${c.manhole} on ${c.segment} at ${c.km} km: humidity ${c.humidity}%`, action: "reseal it in the next maintenance window", target: c.id });
  const digs = (records.permits?.({ state: "active" }) ?? []).filter((p) => LONG.has(p.segment) && (p.risk >= 0.7 || p.distanceM <= 10)).sort((a, b) => b.risk - a.risk || a.distanceM - b.distanceM);
  for (const p of digs.slice(0, 4)) risks.push({ kind: "dig", severity: p.risk >= 0.85 ? "high" : "medium", title: `${p.id} · ${p.holder}`, detail: `${p.project && !p.holder.includes(p.project) ? `${p.project}: ` : ""}${p.distanceM} m from ${p.segment} at ${p.km} km (risk ${Math.round(p.risk * 100)}%), until ${dohaDate(ms(p.endsAt))}`, action: `Basel to remind ${String(p.holder).split(" · ")[0]} of the permit conditions: hand-digging only within 3 m of the duct`, target: p.segment });
  const plant = NETWORK.sites.filter((x) => ["co", "landing", "dc"].includes(x.kind)).map((x) => ({ id: x.id, name: x.name, ...(sensors[x.id] ?? {}), status: (view.sites ?? []).find((y) => y.id === x.id)?.status ?? "ok" }));
  for (const p of plant) {
    if (p.status === "battery" || p.mains === false) risks.push({ kind: "power", severity: "critical", title: `${p.name} on batteries`, detail: `Mains and generator failed: batteries at ${p.battery ?? "?"}%, the room at ${p.temperature ?? "?"} °C`, action: "Gulf MEP Services with a portable generator; shed the non-critical load below 40%", target: p.id });
    else if (p.temperature >= 26) risks.push({ kind: "cooling", severity: "medium", title: `${p.name} running warm`, detail: `${p.temperature} °C in the equipment room (alarm at 27 °C)`, action: "the CO facilities team checks the cooling units", target: p.id });
  }
  risks.sort((a, b) => SEVERITY[b.severity] - SEVERITY[a.severity]);
  const temps = plant.map((p) => p.temperature).filter(Number.isFinite);
  const plantLine = temps.length ? `Central offices, landing station and data centres: ${plant.filter((p) => p.mains !== false && p.status !== "battery").length} of ${plant.length} on mains, ${Math.min(...temps).toFixed(1)}–${Math.max(...temps).toFixed(1)} °C` : null;

  // The next shift's works and changes (the change calendar), the crews and the people waiting.
  const w = works ?? { items: [], conflicts: [], freezes: [] };
  const workItems = w.items.map((i) => ({ id: i.id, kind: i.source === "qnbn" ? "Planned works" : "Change request", type: i.type, title: i.title, where: i.where, window: i.window, status: i.status, notice: i.notice?.given != null ? `${i.notice.given} working days' notice` : "clients not told yet", worst: i.worst ?? null, crew: i.crew ?? i.implementer ?? null }));
  const conflicts = w.conflicts.map((c) => ({ id: c.id, severity: c.severity, rule: c.label, title: c.title, reason: c.reason, advice: c.advice ?? null, items: c.items }));
  const freezes = w.freezes.map((f) => ({ id: f.id, title: f.title, window: f.window ?? windowLabel(ms(f.start), ms(f.end)), detail: f.detail, scope: f.scope }));
  const roster = onCallRoster(s.incoming.kind);
  const field = jobs
    .filter((j) => j.state !== "done")
    .sort((a, b) => (a.state === "on site" ? 0 : 1) - (b.state === "on site" ? 0 : 1) || ms(a.dispatchedAt) - ms(b.dispatchedAt))
    .slice(0, 8)
    .map((j) => ({ id: j.id, crew: j.crew, type: j.type, state: j.state, region: j.region ?? null, segment: j.segment ?? null, ticket: j.ticket ?? j.order ?? null, since: j.state === "on site" ? j.arrivedAt : j.dispatchedAt }));
  const byPriority = Object.fromEntries(["P1", "P2", "P3", "P4"].map((p) => [p, open.filter((t) => t.priority === p).length]));
  const qos = records.qos?.() ?? null;
  const notes = [];
  for (const f of freezes) notes.push(`${f.title}: change freeze ${f.window}${f.scope === "national" ? " (national)" : ""}.`);
  if (plantLine) notes.push(`${plantLine}.`);
  if (qos?.r6?.value != null) notes.push(`R6 this quarter: ${(qos.r6.value * 100).toFixed(1)}% of faults repaired within ${SLA.frtWorkingHours} working hours (target ${Math.round((qos.r6.target ?? SLA.frtTarget) * 100)}%, ${plural(qos.r6.faults ?? 0, "fault")}).`);
  if (missions.length) notes.push(`AI agents: ${plural(missions.length, "mission")} running (${missions.slice(0, 3).map((m) => `${m.id} ${m.label}`).join("; ")}).`);
  return {
    at: iso(now),
    slot: { at: iso(s.at), key: s.key, label: slotLabel(s) },
    outgoing: shiftView(s.outgoing),
    incoming: shiftView(s.incoming),
    incidents: [...twinIncidents, ...faults],
    deadlines,
    risks: risks.slice(0, 10),
    works: { items: workItems, conflicts, freezes },
    crews: { roster, field },
    approvals: approvals.slice(0, 10),
    missions: missions.slice(0, 6),
    kpis: { openTickets: open.length, byPriority, r6: qos?.r6?.value ?? null, r6Target: qos?.r6?.target ?? SLA.frtTarget, availability: qos?.availability ?? null, cables: view.kpis?.cables ?? NETWORK.segments.length, circuitsDown: view.kpis?.down ?? 0, rerouted: view.kpis?.rerouted ?? 0 },
    notes,
  };
}

/** The narrative a person would write from the facts, by rules: the same shape the AI returns. */
export function rulesNarrative(f) {
  const big = f.incidents.filter((i) => i.source === "twin" && ["cut", "power"].includes(i.kind));
  const watch = f.incidents.filter((i) => i.source === "twin" && !["cut", "power"].includes(i.kind));
  const faults = f.incidents.filter((i) => i.source === "ticket");
  const late = f.deadlines.filter((d) => d.late);
  const missing = f.deadlines.filter((d) => d.status === "likely to miss");
  const conflicts = f.works.conflicts;
  const critical = conflicts.filter((c) => c.severity === "critical");
  const works = f.works.items.length;
  const when = f.incoming.kind === "night" ? "tonight" : "today";
  let headline;
  if (big.length) headline = `${big[0].title} still open: ${big[0].impact}`;
  else if (critical.length) headline = `${f.incoming.kind === "night" ? "Tonight's" : "Today's"} works open ${lowerFirst(critical[0].title)} at once: one must move`;
  else if (late.length) headline = `${plural(late.length, "fault")} past the repair deadline, ${plural(f.deadlines.length - late.length, "more")} due this shift`;
  else if (f.deadlines.length) headline = `${plural(f.deadlines.length, "repair deadline")} in your shift, ${plural(works, "planned job")} ${when}`;
  else headline = `Quiet handover: no major incident, ${plural(works, "planned job")} ${when}`;
  const sentences = [
    big.length || watch.length ? `${plural(big.length + watch.length, "incident")} open on the network (${[...big, ...watch].slice(0, 3).map((i) => `${i.ref}: ${i.title}`).join("; ")}).` : "No major incident is open on the network.",
    faults.length ? `${plural(faults.length, "P1/P2 fault")} in the queue (${faults.slice(0, 3).map((x) => `${x.id} ${x.client}`).join(", ")}${faults.length > 3 ? "…" : ""}).` : "No P1 or P2 fault in the queue.",
    f.deadlines.length ? `${plural(f.deadlines.length, "ticket")} ${f.deadlines.length === 1 ? "falls" : "fall"} due for repair before ${dohaTime(ms(f.incoming.end))}${late.length ? `, ${late.length} already late` : ""}${missing.length ? `, ${missing.length} likely to miss` : ""}.` : null,
    `${plural(works, "planned works item or change", "planned works and changes")} in the shift${conflicts.length ? ` with ${plural(conflicts.length, "conflict")}${critical.length ? ` (${critical.length} critical: both paths of a critical circuit open at once)` : ""}` : ", none in conflict"}${f.works.freezes.length ? `; freeze in force: ${f.works.freezes.map((x) => x.title).join(", ")}` : ""}.`,
    f.risks[0] ? `Top risk: ${f.risks[0].title} (${f.risks[0].detail}).` : null,
  ].filter(Boolean);
  const priorities = [
    ...big.map((i) => `${i.ref}: ${i.next}`),
    ...critical.map((c) => `${c.title}: ${c.advice ?? "move one of the works before the window opens"}`),
    ...late.slice(0, 2).map((d) => `${d.id} (${d.client}, ${d.priority}) is ${d.due}: chase ${d.crew ?? "the crew"} and keep the client told every 30 minutes`),
    ...missing.slice(0, 2).map((d) => `${d.id} (${d.client}, ${d.priority}) is likely to miss its deadline (${d.due}): ask the crew for a firm restoration time`),
    !late.length && !missing.length && f.deadlines.length ? `${plural(f.deadlines.length, "repair deadline")} in the shift, the first ${f.deadlines[0].id} (${f.deadlines[0].client}, ${f.deadlines[0].priority}) ${f.deadlines[0].due}: check each crew's restoration time at mid-shift` : null,
    ...watch.map((i) => `${i.ref}: ${i.next}`),
    ...f.risks.filter((r) => r.severity === "high" && !big.some((i) => i.target === r.target)).slice(0, 2).map((r) => `${r.title}: ${r.action ?? r.detail}`),
    f.approvals.length ? `${plural(f.approvals.length, "approval")} waiting for a person: ${f.approvals[0].what}` : null,
    ...conflicts.filter((c) => c.severity === "high").slice(0, 1).map((c) => `${c.title}: ${c.advice ?? c.reason}`),
  ].filter(Boolean);
  const next = Object.fromEntries(f.incidents.map((i) => [i.id, i.next]));
  return { headline: clip(headline, 160), summary: clip(sentences.join(" "), 900), priorities: priorities.slice(0, 5).map((p) => clip(p, 300)), next, notes: f.notes.slice(0, 6), source: "rules" };
}

// ---------- the AI's narrative ----------
const aiReady = () => Boolean(config.chat.endpoint && config.chat.deployment);

/** The narrative by the AI (Yousef, the NOC incident agent), from the facts only; the rules' narrative without it. */
export async function narrativeFor(facts) {
  const fallback = rulesNarrative(facts);
  if (!aiReady()) return fallback;
  try {
    const brief = { ...facts, crews: { field: facts.crews.field, roster: facts.crews.roster.map((r) => `${r.duty}: ${r.name} (${r.status})`) } };
    const result = await chatJson(
      [
        {
          role: "system",
          content: `You are Yousef, the NOC incident agent of Qatar National Broadband Network (QNBN), Qatar's national passive fibre provider. Write the shift handover for the incoming duty NOC manager (${facts.incoming.manager.name}) from the outgoing one (${facts.outgoing.manager.name}), using ONLY the JSON facts given. Plain, calm and exact: QNBN's words (circuits, cables, splice closures, the RFTS/OTDR, R6 repair within 24 working hours, the client's SLA, planned works in the 00:00-05:00 window, the CAB). Return JSON only: {"headline": "max 16 words: the one thing the incoming manager must know", "summary": "3-4 sentences on the shift ahead", "priorities": ["3 to 5 concrete first actions for the incoming manager, most urgent first, each naming the record ID"], "next": {"<incident id from facts.incidents>": "the next action for that incident, one sentence"}, "notes": ["0 to 4 short notes"]}. Never invent incidents, tickets, circuits, people, times or numbers that are not in the facts.`,
        },
        { role: "user", content: JSON.stringify(brief).slice(0, 16_000) },
      ],
      { maxTokens: 1400, timeoutMs: 30_000 },
    );
    const ids = new Set(facts.incidents.map((i) => i.id));
    const next = { ...fallback.next };
    for (const [id, text] of Object.entries(result?.next ?? {})) if (ids.has(id) && clip(text, 300)) next[id] = clip(text, 300);
    const list = (v, n, max) => (Array.isArray(v) ? v.map((x) => clip(x, max)).filter(Boolean).slice(0, n) : []);
    return {
      headline: clip(result?.headline, 160) || fallback.headline,
      summary: clip(result?.summary, 900) || fallback.summary,
      priorities: list(result?.priorities, 5, 300).length ? list(result?.priorities, 5, 300) : fallback.priorities,
      next,
      notes: [...new Set([...list(result?.notes, 4, 240), ...fallback.notes])].slice(0, 7),
      source: "ai",
      model: config.chat.deployment,
    };
  } catch (error) {
    console.warn("[noc handover] the AI's narrative fell back to rules:", error.message);
    return fallback;
  }
}

// ---------- where the people and systems are (read when needed, so the module loads anywhere) ----------
async function liveExtras() {
  const [access, loop, flows, personas] = await Promise.all([import("../agent-access.js").catch(() => null), import("../human-loop.js").catch(() => null), import("../workflows.js").catch(() => null), import("../personas.js").catch(() => null)]);
  const agents = personas?.AGENTS ?? {};
  const approvals = [];
  for (const r of access?.agentAccess?.pending?.() ?? []) if (!r.practice) approvals.push({ id: r.id, kind: "approval", what: clip(r.what, 160), who: r.agentName ?? agents[r.agent]?.name ?? r.agent, amount: r.amount ?? null, since: r.at, missionId: r.missionId ?? null });
  try {
    for (const c of loop?.humanLoop?.view?.()?.cases ?? []) if (c.status === "waiting") approvals.push({ id: c.id, kind: c.kindLabel ?? c.kind, what: clip(c.title, 160), who: c.agent?.name ?? null, amount: c.amount ?? null, since: c.createdAt, missionId: c.source?.missionId ?? null });
  } catch {
    // The human loop is optional here.
  }
  const FINAL = new Set(["completed", "rejected", "cancelled"]);
  const missions = (flows?.workflows?.list?.() ?? []).filter((w) => !FINAL.has(w.status) && !w.data?.autopilot).slice(0, 12).map((w) => ({ id: w.id, label: w.label, title: clip(w.title || w.label, 120), lead: agents[w.lead]?.name ?? w.lead, status: w.status, statusText: clip(w.statusText, 140), clock: w.clock ?? null }));
  return { approvals, missions };
}

/**
 * What the AI workforce did in the outgoing shift (server/noc/handover-workforce.js): the missions, their outcomes, the
 * hours returned and what waits for the incoming manager. `sources.cards` stands in for the live missions (tests);
 * without the module (or the missions) the handover is written without the section.
 */
async function workforceOf(slot, now, sources = null) {
  try {
    const mod = await import("./handover-workforce.js");
    const from = slot.outgoing.start;
    const to = Math.min(now, slot.outgoing.end);
    if (sources) {
      if (!Array.isArray(sources.cards)) return null;
      const s = mod.shiftSummary(sources.cards, { from, to, now });
      return { ...s, sentence: mod.shiftSentence(s) };
    }
    return await mod.workforceInShift({ from, to, now });
  } catch (error) {
    console.warn("[noc handover] the AI workforce's shift could not be read:", error.message);
    return null;
  }
}

async function telecomActive() {
  const mod = await import("../industry.js").catch(() => null);
  try {
    return (mod?.industry?.active?.().id ?? "telecom") === "telecom";
  } catch {
    return true;
  }
}

const baseUrl = () => (config.publicHost ? `https://${config.publicHost}` : `http://localhost:${config.port}`);

// ---------- what the email and the Teams card say (Admin › Messages) ----------
const HANDOVER_VARS = {
  firstName: ["The incoming duty manager's first name", "Suresh"],
  incomingManager: ["The incoming duty manager", "Suresh Pillai"],
  outgoingManager: ["The outgoing duty manager", "Mariam Al-Sulaiti"],
  slot: ["The handover", "19:00 handover · Wed 25 Nov"],
  incomingShift: ["The incoming shift", "Night shift"],
  outgoingShift: ["The outgoing shift", "Day shift"],
  shift: ["The incoming shift, as in a sentence", "night shift"],
  starts: ["When the incoming shift starts (Doha time)", "19:00"],
  window: ["The incoming shift's hours", "Wed 25 Nov 19:00 → Thu 26 Nov 07:00"],
  headline: ["The handover's headline", "Fibre cut on LUS-WB-02: splicing under way"],
  summary: ["The handover's summary, from the live records", "One fibre cut is open on the Lusail trunk; two P2 tickets fall due in the night."],
  id: ["The handover's reference", "HO-261125-1900-1"],
  printUrl: ["The printable copy", "https://console.example/api/noc/handover/HO-261125-1900-1/print"],
  link: ["The handover in the console", "https://console.example/?view=noc&section=handover"],
};
export const handoverMessages = defineMessages({
  id: "messages.handover",
  title: "NOC shift handover",
  description: "The handover the incoming duty NOC manager gets at 07:00 and 19:00 (and on demand): the email, and the card in Teams. Its facts and lists (incidents, deadlines, risks, works, crews, approvals, notes) come from the live records between the opening and the closing.",
  editions: ["telecom"],
  fields: templates(HANDOVER_VARS, [
    { key: "subject", label: "Email: subject", required: true, max: 300, default: "Shift handover · {{slot}}: {{headline}}" },
    { key: "heading", label: "Email: heading", required: true, max: 200, default: "Shift handover" },
    { key: "subheading", label: "Email: under the heading", max: 200, default: "{{outgoingShift}} → {{incomingShift}} · {{window}}" },
    { key: "intro", label: "Email: opening", help: "Before the handover's facts and lists", max: 1500, default: "{{firstName}}, your {{shift}} starts at {{starts}}. {{summary}}" },
    { key: "closingTitle", label: "Email: closing, title", max: 200, default: "Acknowledge the handover" },
    { key: "closing", label: "Email: closing", default: "In the console: NOC › Shift handover › Acknowledge. The printable copy: {{printUrl}}" },
    { key: "cardKicker", label: "Teams card: above the title", help: "The title is the handover's headline", required: true, max: 120, default: "Shift handover" },
    { key: "cardSubtitle", label: "Teams card: under the title", max: 200, default: "{{slot}} · {{outgoingManager}} → {{incomingManager}}" },
    { key: "cardSummary", label: "Teams notification", help: "What Teams shows in the activity feed and the chat list", required: true, max: 300, default: "Shift handover · {{headline}}" },
  ]),
});

const handoverVars = (h) => ({
  firstName: firstName(h.incoming.manager.name),
  incomingManager: h.incoming.manager.name,
  outgoingManager: h.outgoing.manager.name,
  slot: h.slot.label,
  incomingShift: h.incoming.label,
  outgoingShift: h.outgoing.label,
  shift: h.incoming.label?.toLowerCase() ?? "",
  starts: dohaTime(ms(h.incoming.start)),
  window: h.incoming.window,
  headline: h.headline,
  summary: h.summary,
  id: h.id,
  printUrl: `${baseUrl()}/api/noc/handover/${h.id}/print`,
  link: `${baseUrl()}/?view=noc&section=handover`,
});

// ---------- delivery: email and Teams ----------
/** The incoming duty manager as the mailer and Teams reach them (crew A's is the console's own contact). */
async function contactOf(manager) {
  const base = { key: manager.key, name: manager.name, role: manager.role, email: manager.email, realEmail: manager.key === "c_noc_manager" ? STAFF_REACH.c_noc_manager || null : null, upn: manager.upn ?? null };
  if (manager.key !== "c_noc_manager") return base;
  const [personas, ind] = await Promise.all([import("../personas.js").catch(() => null), import("../industry.js").catch(() => null)]);
  let live = null;
  try {
    live = personas?.CONTACTS?.[ind?.industry?.contactKey?.(manager.key) ?? manager.key] ?? null;
  } catch {
    live = null;
  }
  return live ? { ...base, name: live.name ?? base.name, email: live.email ?? base.email, realEmail: live.realEmail ?? base.realEmail } : base;
}

/** The handover as an email to the incoming duty manager (the mailer's blocks). */
export function handoverEmail(h) {
  const t = handoverMessages.get();
  const vars = handoverVars(h);
  const critical = h.works.conflicts.some((c) => c.severity === "critical");
  const ack = { title: line(t.closingTitle, vars), text: fill(t.closing, vars) };
  return {
    subject: line(t.subject, vars),
    heading: line(t.heading, vars),
    subheading: line(t.subheading, vars),
    blocks: [
      ...paragraphs(t.intro, vars),
      { type: "facts", rows: [["Handover", h.slot.label], ["From", `${h.outgoing.manager.name} (${h.outgoing.label.toLowerCase()}, crew ${h.outgoing.crew})`], ["To", `${h.incoming.manager.name} (crew ${h.incoming.crew})`], ["Open tickets", `${h.kpis.openTickets} (P1 ${h.kpis.byPriority.P1 ?? 0} · P2 ${h.kpis.byPriority.P2 ?? 0})`], ["Written by", h.ai?.source === "ai" ? "Yousef, NOC Incident Agent (AI, from the live records)" : "Yousef, NOC Incident Agent (from the live records)"]] },
      h.priorities.length && { type: "list", title: "First things for your shift", items: h.priorities },
      h.workforce?.counts?.missions && { type: "list", title: "What the AI workforce did this shift", items: [h.workforce.sentence, ...(h.workforce.outcomes ?? []).slice(0, 5).map((o) => `${o.lead ? `${o.lead}: ` : ""}${o.text}`)].filter(Boolean) },
      h.workforce?.waiting?.length && { type: "callout", tone: "warn", title: `${plural(h.workforce.waiting.length, "approval")} from the AI workforce waiting for you`, text: h.workforce.waiting.slice(0, 4).map((w) => `${w.title}${w.mission ? ` (${w.mission})` : ""}`).join(" · ") },
      h.incidents.length && { type: "list", title: "Open incidents and the next action", items: h.incidents.map((i) => `${i.ref} · ${i.title}: ${i.next}`) },
      h.deadlines.length && { type: "list", title: "Repair deadlines in your shift", items: h.deadlines.map((d) => `${d.id} ${d.priority} · ${d.client}: ${d.status}, due ${d.due} (${d.profile} SLA or R6)`) },
      h.risks.length && { type: "list", title: "Risks", items: h.risks.map((r) => `${r.title}: ${r.detail}`) },
      { type: "list", title: "Works and changes in your shift", items: h.works.items.length ? h.works.items.map((w) => `${w.id} · ${w.type} · ${w.where} · ${w.window}${w.worst ? ` (${w.worst} conflict)` : ""}`) : ["None planned"] },
      h.works.conflicts.length && { type: "callout", tone: critical ? "bad" : "warn", title: `${plural(h.works.conflicts.length, "conflict")} on the change calendar`, text: h.works.conflicts.slice(0, 3).map((c) => `${c.title}. ${c.advice ?? ""}`).join(" ") },
      { type: "list", title: "On duty and standby", items: h.crews.roster.map((r) => `${r.duty}: ${r.name} (${r.status})`) },
      h.approvals.length && { type: "callout", tone: "warn", title: `${plural(h.approvals.length, "approval")} waiting for a person`, text: h.approvals.slice(0, 3).map((a) => a.what).join(" · ") },
      h.notes.length && { type: "list", title: "Notes", items: h.notes },
      (ack.title || ack.text) && { type: "callout", tone: "info", ...ack },
    ].filter(Boolean),
  };
}

/** The handover as a Teams card's model (teams-cards.js noticeCard). */
export function handoverNotice(h, agents = {}) {
  const t = handoverMessages.get();
  const vars = handoverVars(h);
  const urgent = h.works.conflicts.some((c) => c.severity === "critical") || h.incidents.some((i) => i.severity === "critical");
  const agent = agents.operations;
  return {
    kicker: line(t.cardKicker, vars),
    title: h.headline,
    subtitle: line(t.cardSubtitle, vars),
    status: h.ack ? "Acknowledged" : "To acknowledge",
    tone: h.ack ? "Good" : urgent ? "Attention" : "Warning",
    agent: agent ? { key: "operations", name: agent.name, title: agent.title, department: agent.department ?? "" } : null,
    line: clip(h.summary, 320),
    facts: [["Open incidents", String(h.incidents.length)], ["Repair deadlines this shift", String(h.deadlines.length)], ["Works and changes", `${h.works.items.length}${h.works.conflicts.length ? ` (${plural(h.works.conflicts.length, "conflict")})` : ""}`], ["Approvals waiting", String(h.approvals.length)], ...(h.workforce?.counts?.missions ? [["AI workforce this shift", `${plural(h.workforce.counts.missions, "mission")} · ${h.workforce.hoursReturned} h returned`]] : [])],
    bullets: h.priorities.slice(0, 4),
    links: [["Open the handover", vars.link], ["Print view", vars.printUrl]],
    summary: line(t.cardSummary, vars),
  };
}

async function deliverEmail(h, to, override) {
  const spec = { agentKey: "operations", to, kind: "handover", ...handoverEmail(h) };
  if (override) return override(spec);
  const mod = await import("../mailer.js").catch(() => null);
  if (!mod?.mailer) return { status: "unavailable", to: to.name, subject: spec.subject, detail: "Email is not available" };
  const e = await mod.mailer.send(spec);
  const ok = ["sent", "queued"].includes(e?.status);
  return { status: e?.status ?? "failed", to: to.name, address: e?.deliveredTo ?? null, ref: e?.id ?? null, subject: spec.subject, detail: ok ? `Emailed to ${e.deliveredTo}${e.status === "queued" ? " (in the outbox)" : ""}` : (e?.reason ?? `Not sent (${e?.status ?? "no record"})`) };
}

async function deliverTeams(h, person, override) {
  const [mod, cards, personas] = override ? [null, null, null] : await Promise.all([import("../teams.js").catch(() => null), import("../teams-cards.js").catch(() => null), import("../personas.js").catch(() => null)]);
  const notice = handoverNotice(h, personas?.AGENTS ?? {});
  const card = { title: notice.title, subtitle: notice.subtitle, facts: notice.facts, bullets: notice.bullets };
  if (override) return override(notice, person);
  if (!mod?.teams || !cards?.noticeCard) return { status: "unavailable", detail: "Microsoft Teams is not available", card };
  if (!mod.teams.enabled) return { status: "not-configured", detail: "Microsoft Teams is not set up (Admin › Microsoft Teams): the card is ready to send", card };
  if (!person.upn) return { status: "not-reachable", detail: `${person.name} has no Microsoft 365 account in this tenant, so Teams cannot reach them`, card };
  const r = await mod.teams.sendCardTo({ id: null, upn: person.upn, name: person.name }, cards.noticeCard(mod.teams.cardContext(), notice), notice.summary);
  return r.ok ? { status: "sent", detail: `Card sent to ${person.name} in Teams`, card } : { status: "not-sent", detail: r.reason ?? "Teams did not accept the card", card };
}

// ---------- the handovers kept, the schedule and the acknowledgements ----------
const summaryOf = (h) => ({ id: h.id, slot: h.slot, outgoing: h.outgoing.manager.name, incoming: h.incoming.manager.name, outgoingShift: h.outgoing.label, incomingShift: h.incoming.label, createdAt: h.createdAt, trigger: h.trigger, by: h.by, headline: h.headline, ai: h.ai?.source ?? "rules", ack: h.ack ? { by: h.ack.by, at: h.ack.at } : null, delivery: h.delivery ? { email: h.delivery.email?.status ?? null, teams: h.delivery.teams?.status ?? null } : null, counts: { incidents: h.incidents.length, deadlines: h.deadlines.length, risks: h.risks.length, works: h.works.items.length, conflicts: h.works.conflicts.length } });

class ShiftHandover extends EventEmitter {
  #list = [];
  #write = null;
  #timer = null;
  #busy = false;

  async load() {
    const data = await readJson(nocFile("handover"));
    if (data?.version === 1 && Array.isArray(data.handovers)) this.#list = data.handovers.slice(0, MAX_KEPT);
  }

  #save() {
    this.#write ??= writeQueue(nocFile("handover"), "noc-handover");
    return this.#write(JSON.stringify({ version: 1, handovers: this.#list }, null, 1));
  }

  /** The schedule: a handover at 07:00 and at 19:00 Doha (checked every 30 seconds; a restart catches up on the one it missed). */
  start() {
    if (this.#timer) return;
    const run = () => this.tick().catch((error) => console.error("[noc handover] the scheduled handover failed:", error.message));
    this.#timer = setInterval(run, 30_000);
    this.#timer.unref?.();
    setTimeout(run, 20_000).unref?.();
  }

  /** Writes the handover of the slot that has just passed if none was written for it (sent when on time, kept when late). */
  async tick(now = Date.now(), { sources = null } = {}) {
    if (this.#busy) return null;
    const slot = slotAt(now);
    const late = now - slot.at;
    if (late > 6 * H || this.#list.some((h) => h.slot.key === slot.key && ["schedule", "catch-up"].includes(h.trigger))) return null;
    if (!sources && !(await telecomActive())) return null;
    return this.generate({ slot, now, trigger: late < 10 * 60_000 ? "schedule" : "catch-up", send: !sources && late < 30 * 60_000, by: "the 07:00 and 19:00 schedule", sources });
  }

  /** The demo reset: no handovers kept (the schedule writes the current shift's again, without sending it). */
  async reset() {
    this.#list = [];
    await this.#save();
    this.emit("change");
  }

  list() {
    return this.#list.map(summaryOf);
  }

  get(id) {
    return this.#list.find((h) => h.id === String(id ?? "")) ?? null;
  }

  latest() {
    return this.#list[0] ?? null;
  }

  #find(id) {
    const h = this.get(id);
    if (!h) throw fail(404, `There is no shift handover ${clip(id, 30)}`);
    return h;
  }

  /**
   * Writes a handover: for `slot` (default the next one: from the shift under way to the next), from the live records
   * or `sources` ({ twin, records, works, approvals, missions }, for tests), with the AI's narrative (or the rules').
   * `send` emails it to the incoming duty manager and sends it to them in Teams.
   */
  async generate({ trigger = "on demand", by = null, send = false, slot = null, now = Date.now(), sources = null, deliver = null } = {}) {
    this.#busy = true;
    try {
      const s = slot ?? nextSlot(now);
      const extras = sources ? { approvals: sources.approvals ?? [], missions: sources.missions ?? [] } : await liveExtras();
      const works = sources?.works ?? changeCalendar.between(s.incoming.start, s.incoming.end, { now });
      const facts = handoverFacts({ now, slot: s, twin: sources?.twin ?? networkTwin, records: sources?.records ?? qnbn, works, ...extras });
      const story = await narrativeFor(facts);
      const workforce = await workforceOf(s, now, sources);
      const n = this.#list.filter((h) => h.slot.key === s.key).length;
      const id = `HO-${s.key.slice(2, 10).replace(/-/g, "")}-${s.key.slice(11)}00${n ? `-${n + 1}` : ""}`;
      const h = {
        id,
        createdAt: iso(now),
        trigger,
        by,
        ...facts,
        incidents: facts.incidents.map((i) => ({ ...i, next: story.next?.[i.id] ?? i.next })),
        headline: story.headline,
        summary: story.summary,
        priorities: story.priorities,
        notes: story.notes,
        workforce,
        ai: { source: story.source, model: story.model ?? null },
        delivery: null,
        ack: null,
      };
      this.#list = [h, ...this.#list].slice(0, MAX_KEPT);
      await this.#save();
      this.emit("change");
      console.log(`[noc handover] ${h.id} (${trigger}) ${h.outgoing.manager.name} → ${h.incoming.manager.name} · ${h.ai.source}`);
      if (send) return await this.send(h.id, { by, deliver });
      return h;
    } finally {
      this.#busy = false;
    }
  }

  /** Emails the handover to the incoming duty manager and sends it to them in Teams; each says what happened. */
  async send(id, { by = null, deliver = null } = {}) {
    const h = this.#find(id);
    const to = await contactOf(DUTY_MANAGERS.find((m) => m.key === h.incoming.manager.key) ?? DUTY_MANAGERS[0]);
    const [email, teams] = await Promise.all([deliverEmail(h, to, deliver?.email).catch((error) => ({ status: "failed", to: to.name, detail: clip(error.message, 200) })), deliverTeams(h, to, deliver?.teams).catch((error) => ({ status: "failed", detail: clip(error.message, 200) }))]);
    h.delivery = { at: iso(Date.now()), by, to: { name: to.name, role: to.role, email: to.email }, email, teams };
    await this.#save();
    this.emit("change");
    return h;
  }

  /** The incoming duty manager takes the handover over (once; a second press keeps the first acknowledgement). */
  async acknowledge(id, { by = null, note = null } = {}) {
    const h = this.#find(id);
    if (!h.ack) {
      const t = Date.now();
      h.ack = { by: by || h.incoming.manager.name, at: iso(t), clock: dohaTime(t), note: clip(note, 300) || null, forManager: h.incoming.manager.name };
      await this.#save();
      this.emit("change");
    }
    return h;
  }

  /** The console's page: the latest handover, the history, the rota and the schedule. */
  async view({ now = Date.now() } = {}) {
    const [mail, tms] = await Promise.all([import("../mailer.js").catch(() => null), import("../teams.js").catch(() => null)]);
    const days = Array.from({ length: 4 }, (_, i) => dohaDay(dohaMidnight(dohaDay(now)) + i * DAY + 12 * H));
    const up = nextSlot(now);
    return {
      at: iso(now),
      latest: this.latest(),
      history: this.list(),
      schedule: { slots: SLOTS.map((h) => `${pad(h)}:00`), timeZone: "Asia/Qatar (UTC+3)", next: nextRuns(now, 2), current: shiftView(shiftAt(now)), upcoming: { at: iso(up.at), label: slotLabel(up), outgoing: shiftView(up.outgoing), incoming: shiftView(up.incoming) } },
      rota: { pattern: ROTA_PATTERN, crews: DUTY_MANAGERS.map(({ crew, name, role }) => ({ crew, name, role })), days: days.map((d) => ({ date: d, label: dohaDate(dohaMidnight(d) + 12 * H), day: crewsOn(d).day.name, dayCrew: crewsOn(d).day.crew, night: crewsOn(d).night.name, nightCrew: crewsOn(d).night.crew })) },
      channels: { email: Boolean(mail?.mailer?.ready), teams: Boolean(tms?.teams?.enabled), ai: aiReady() },
    };
  }

  /** The handover as a printable page (QNBN-branded, A4). */
  printHtml(id) {
    return printPage(this.#find(id));
  }
}

// ---------- the print view ----------
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const when = (v) => (v ? `${dohaDate(ms(v))} ${dohaTime(ms(v))}` : "–");
const chip = (text, tone = "") => `<span class="chip ${tone}">${esc(text)}</span>`;
const TONE = { critical: "bad", high: "bad", medium: "warn", low: "info", late: "bad", "likely to miss": "warn", "on track": "ok" };
function rows(list, cells) {
  return list.map((x) => `<tr>${cells(x).map((c) => `<td>${c}</td>`).join("")}</tr>`).join("");
}
function section(title, body, empty) {
  return `<section><h2>${esc(title)}</h2>${body || `<p class="empty">${esc(empty)}</p>`}</section>`;
}
function table(head, body) {
  return body ? `<table><thead><tr>${head.map((x) => `<th>${esc(x)}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table>` : "";
}

const STATUS_WORDS = { completed: "Done", working: "Working", awaiting_approval: "Waiting for a person", waiting_call: "Waiting for a call", needs_attention: "Needs a person", cancelled: "Cancelled", rejected: "Declined" };

/** The print view's "What the AI workforce did this shift": the figures, the missions with their outcomes, who was in the loop and what waits for the incoming manager. */
function workforcePrint(h, kpi) {
  const w = h.workforce;
  if (!w) return "";
  if (!w.counts?.missions) return section("What the AI workforce did this shift", "", "The AI workforce ran no mission in this shift.");
  const v = w.value ?? {};
  const qarText = (n) => `QAR ${Math.round(Number(n) || 0).toLocaleString("en-US")}`;
  const figures = `<div class="kpis four">${kpi("Missions", w.counts.missions, `${w.counts.completed} completed · ${w.counts.running} under way`)}${kpi("Hours returned", w.hoursReturned, "staff time the agents did", "ok")}${kpi("Credits avoided", qarText(v.creditsAvoidedQar), v.revenueProtectedQar ? `${qarText(v.revenueProtectedQar)} a month protected` : "SLA annex")}${kpi("Waiting for you", w.waiting.length, "approvals and tasks", w.waiting.length ? "warn" : "ok")}</div>`;
  const missions = table(["Mission", "Led by", "Outcome"], rows(w.missions.slice(0, 12), (m) => [`<span class="mono">${esc(m.id)}</span><br>${esc(m.title)}`, esc(m.lead ?? "–"), `${chip(STATUS_WORDS[m.status] ?? m.status, m.status === "completed" ? "ok" : m.status === "needs_attention" ? "bad" : "info")} ${esc(m.outcome ?? m.statusText ?? "")}`]));
  const loop = [["People", w.cast.people], ["Partners", w.cast.partners], ["Clients", w.cast.customers]].filter(([, list]) => list.length).map(([label, list]) => `<li><b>${esc(label)}:</b> ${esc(list.slice(0, 10).join(", "))}${list.length > 10 ? "…" : ""}</li>`).join("");
  const waiting = w.waiting.length ? `<div class="callout"><b>Waiting for you (${w.waiting.length})</b>${esc(w.waiting.slice(0, 6).map((x) => `${x.title}${x.mission ? ` · ${x.mission}` : ""}`).join(" · "))}</div>` : "";
  return section("What the AI workforce did this shift", `<p>${esc(w.sentence ?? "")}</p>${figures}${missions}${loop ? `<ul>${loop}</ul>` : ""}${waiting}`, "");
}

function printPage(h) {
  const k = h.kpis;
  const conflicts = h.works.conflicts;
  const kpi = (label, value, note = "", tone = "") => `<div class="kpi ${tone}"><span>${esc(label)}</span><strong>${esc(value)}</strong>${note ? `<small>${esc(note)}</small>` : ""}</div>`;
  const ack = h.ack ? `<div class="ack done"><strong>Acknowledged</strong> by ${esc(h.ack.by)} on ${esc(when(h.ack.at))}${h.ack.note ? ` · “${esc(h.ack.note)}”` : ""}</div>` : `<div class="ack"><div><span>Incoming duty NOC manager</span><i></i><small>${esc(h.incoming.manager.name)}</small></div><div><span>Signature</span><i></i></div><div><span>Time</span><i></i></div></div>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Shift handover ${esc(h.id)} · QNBN Network Operations Centre</title>
<style>
:root{--navy:#0b1730;--ink:#0f172a;--ink2:#334155;--ink3:#64748b;--line:#e2e8f0;--accent:#0e7490;--bad:#b91c1c;--warn:#b45309;--ok:#047857;--info:#1d4ed8}
*{box-sizing:border-box}body{margin:0;background:#eef2f7;color:var(--ink);font:13px/1.5 "Segoe UI",Arial,sans-serif}
.page{max-width:1040px;margin:24px auto;background:#fff;border-radius:14px;box-shadow:0 18px 40px -24px rgb(15 23 42/.45);overflow:hidden}
header{display:flex;align-items:center;justify-content:space-between;gap:20px;padding:20px 28px;background:linear-gradient(110deg,#fff 55%,#e0f2fe);border-bottom:4px solid var(--accent)}
header img{height:42px}header .org{color:var(--ink3);font-size:12px;letter-spacing:.08em;text-transform:uppercase}
header .doc{text-align:right}header .doc b{display:block;font-size:20px;letter-spacing:.04em;color:var(--navy)}header .doc span{color:var(--ink2)}
.hero{padding:22px 28px 10px}.hero h1{margin:0 0 8px;font-size:22px;line-height:1.25;color:var(--navy)}.hero p{margin:0;color:var(--ink2);font-size:14px;max-width:86ch}
.shift{display:grid;grid-template-columns:1fr auto 1fr;gap:14px;align-items:center;padding:16px 28px}
.person{border:1px solid var(--line);border-radius:12px;padding:12px 14px}.person span{display:block;color:var(--ink3);font-size:11px;text-transform:uppercase;letter-spacing:.08em}.person b{font-size:15px}.person small{display:block;color:var(--ink2)}
.arrow{font-size:22px;color:var(--accent)}
.kpis{display:grid;grid-template-columns:repeat(6,1fr);gap:10px;padding:4px 28px 16px}
.kpi{border:1px solid var(--line);border-radius:10px;padding:10px 12px}.kpi span{display:block;color:var(--ink3);font-size:10.5px;text-transform:uppercase;letter-spacing:.07em}.kpi strong{font-size:20px}.kpi small{display:block;color:var(--ink3)}
.kpi.bad strong{color:var(--bad)}.kpi.warn strong{color:var(--warn)}.kpi.ok strong{color:var(--ok)}
.kpis.four{grid-template-columns:repeat(4,1fr);padding:4px 0 12px}
section{padding:6px 28px 14px;break-inside:avoid}h2{margin:10px 0 8px;font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:var(--accent)}
ol{margin:0;padding-left:20px}ol li{margin:0 0 6px;font-size:13.5px}
table{width:100%;border-collapse:collapse}th{padding:6px 8px;border-bottom:1.5px solid var(--line);color:var(--ink3);font-size:10.5px;text-align:left;text-transform:uppercase;letter-spacing:.06em}td{padding:7px 8px;border-bottom:1px solid #f1f5f9;vertical-align:top}
.mono{font-family:Consolas,"Cascadia Mono",monospace;font-size:12px;white-space:nowrap}
.chip{display:inline-block;padding:1px 8px;border-radius:999px;background:#f1f5f9;color:var(--ink2);font-size:11px;font-weight:600;white-space:nowrap}.chip.bad{background:#fef2f2;color:var(--bad)}.chip.warn{background:#fff7e6;color:var(--warn)}.chip.ok{background:#ecfdf3;color:var(--ok)}.chip.info{background:#eef4ff;color:var(--info)}
.callout{margin:8px 0 0;padding:10px 12px;border-left:4px solid var(--warn);border-radius:8px;background:#fffbeb}.callout.bad{border-color:var(--bad);background:#fef2f2}.callout b{display:block}
.empty{margin:0;color:var(--ink3)}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:18px}
.ack{display:grid;grid-template-columns:2fr 1.4fr 1fr;gap:18px;margin:8px 28px 6px;padding:14px 0 4px}.ack span{display:block;color:var(--ink3);font-size:11px;text-transform:uppercase;letter-spacing:.07em}.ack i{display:block;height:28px;border-bottom:1.5px solid var(--ink3)}.ack small{color:var(--ink2)}
.ack.done{display:block;padding:12px 14px;border:1px solid #b5e5cc;border-radius:10px;background:#ecfdf3;color:var(--ok)}
footer{display:flex;justify-content:space-between;gap:12px;padding:12px 28px 18px;color:var(--ink3);font-size:11.5px;border-top:1px solid var(--line)}
.bar{position:sticky;top:0;z-index:2;display:flex;justify-content:flex-end;gap:8px;max-width:1040px;margin:0 auto;padding:12px 0 0}.bar button{border:0;border-radius:8px;padding:8px 16px;background:var(--navy);color:#fff;font:600 13px "Segoe UI",Arial,sans-serif;cursor:pointer}
@media print{@page{size:A4;margin:12mm}body{background:#fff}.bar{display:none}.page{margin:0;max-width:none;box-shadow:none;border-radius:0}.kpis{grid-template-columns:repeat(6,1fr)}.kpis.four{grid-template-columns:repeat(4,1fr)}tr,section{break-inside:avoid}}
@media (max-width:760px){.kpis,.kpis.four{grid-template-columns:repeat(2,1fr)}.cols,.shift{grid-template-columns:1fr}.arrow{display:none}}
</style></head>
<body>
<div class="bar"><button type="button" onclick="window.print()">Print or save as PDF</button></div>
<main class="page">
<header><div><img src="/brand/qnbn-wordmark.png" alt="QNBN · Qatar National Broadband Network"><div class="org">Network Operations Centre · Doha</div></div><div class="doc"><b>SHIFT HANDOVER</b><span class="mono">${esc(h.id)}</span> · <span>${esc(h.slot.label)}</span></div></header>
<div class="hero"><h1>${esc(h.headline)}</h1><p>${esc(h.summary)}</p></div>
<div class="shift"><div class="person"><span>Outgoing · ${esc(h.outgoing.label)} · crew ${esc(h.outgoing.crew)}</span><b>${esc(h.outgoing.manager.name)}</b><small>${esc(h.outgoing.window)}</small></div><div class="arrow" aria-hidden="true">→</div><div class="person"><span>Incoming · ${esc(h.incoming.label)} · crew ${esc(h.incoming.crew)}</span><b>${esc(h.incoming.manager.name)}</b><small>${esc(h.incoming.window)}</small></div></div>
<div class="kpis">${kpi("Open tickets", k.openTickets, `P1 ${k.byPriority.P1 ?? 0} · P2 ${k.byPriority.P2 ?? 0}`, k.byPriority.P1 ? "bad" : "")}${kpi("Open incidents", h.incidents.length, "", h.incidents.some((i) => i.severity === "critical") ? "bad" : "")}${kpi("Repair deadlines", h.deadlines.length, `${h.deadlines.filter((d) => d.late).length} late`, h.deadlines.some((d) => d.late) ? "bad" : h.deadlines.length ? "warn" : "ok")}${kpi("Works & changes", h.works.items.length, `${conflicts.length} conflicts`, conflicts.some((c) => c.severity === "critical") ? "bad" : conflicts.length ? "warn" : "ok")}${kpi("Approvals waiting", h.approvals.length, "for a person", h.approvals.length ? "warn" : "ok")}${kpi("R6 this quarter", k.r6 == null ? "–" : `${(k.r6 * 100).toFixed(1)}%`, `target ${Math.round((k.r6Target ?? 0.9) * 100)}%`, k.r6 != null && k.r6 < (k.r6Target ?? 0.9) ? "bad" : "ok")}</div>
${section("First things for the shift", h.priorities.length ? `<ol>${h.priorities.map((p) => `<li>${esc(p)}</li>`).join("")}</ol>` : "", "Nothing pressing at handover.")}
${workforcePrint(h, kpi)}
${section("Open incidents and the next action", table(["Ref", "What", "Impact", "Next action"], rows(h.incidents, (i) => [`<span class="mono">${esc(i.ref)}</span><br>${chip(i.label, TONE[i.severity])}`, esc(i.title), esc(i.impact ?? ""), esc(i.next)])), "No incident open at handover.")}
${section("Repair deadlines in the incoming shift", table(["Ticket", "Client", "Due", "SLA / R6", "Status"], rows(h.deadlines, (d) => [`<span class="mono">${esc(d.id)}</span> ${chip(d.priority, d.priority === "P1" ? "bad" : "warn")}`, esc(d.client), `${esc(when(d.dueAt))}<br><small>${esc(d.due)}</small>`, `${esc(d.profile)} SLA ${esc(when(d.slaDueAt))}<br><small>R6 ${esc(when(d.r6DueAt))}</small>`, chip(d.status, TONE[d.status])])), "No ticket falls due in the shift.")}
${section("Risks", table(["Risk", "Detail", "What to do"], rows(h.risks, (r) => [`${chip(r.severity, TONE[r.severity])} ${esc(r.title)}`, esc(r.detail), esc(r.action ?? "")])), "No fibre, digging or plant risk above normal.")}
${section("Works and changes in the incoming shift", `${table(["Works", "Type", "Where", "Window", "Notice"], rows(h.works.items, (w) => [`<span class="mono">${esc(w.id)}</span>${w.worst ? ` ${chip(w.worst, TONE[w.worst])}` : ""}`, esc(w.type), esc(w.where), esc(w.window), esc(w.notice)]))}${conflicts.map((c) => `<div class="callout ${c.severity === "critical" ? "bad" : ""}"><b>${esc(c.title)} · ${esc(c.rule)}</b>${esc(c.reason)}${c.advice ? ` <em>${esc(c.advice)}</em>` : ""}</div>`).join("")}${h.works.freezes.map((f) => `<div class="callout"><b>Freeze · ${esc(f.title)} · ${esc(f.window)}</b>${esc(f.detail)}</div>`).join("")}`, "No works or changes in the shift.")}
<section><h2>Crews</h2><div class="cols"><div>${table(["On duty and standby", "Who", "Status"], rows(h.crews.roster, (r) => [esc(r.duty), `${esc(r.name)}${r.organisation && !/Qatar National Broadband/.test(r.organisation) ? `<br><small>${esc(r.organisation)}</small>` : ""}`, chip(r.status, r.status === "On duty" || r.status === "On site" ? "ok" : "info")]))}</div><div>${h.crews.field.length ? table(["In the field", "Job", "Since"], rows(h.crews.field, (j) => [`${esc(j.crew)}<br>${chip(j.state, j.state === "on site" ? "ok" : "info")}`, `${esc(j.type)}${j.ticket ? `<br><span class="mono">${esc(j.ticket)}</span>` : ""}`, esc(when(j.since))])) : `<p class="empty">No crew in the field.</p>`}</div></div></section>
${section("Waiting for a person", table(["What", "Who asked", "Since"], rows(h.approvals, (a) => [esc(a.what), esc(a.who ?? "–"), esc(when(a.since))])), "No approval waiting.")}
${section("Notes", h.notes.length ? `<ol>${h.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ol>` : "", "No notes.")}
${ack}
<footer><span>Written by Yousef, NOC Incident Agent${h.ai?.source === "ai" ? " (AI)" : ""}, from QNBN's live records · ${esc(when(h.createdAt))} · ${esc(h.trigger)}${h.by ? ` (${esc(h.by)})` : ""}</span><span>QNBN · Qatar National Broadband Network · NOC 24/7 · 800 7626</span></footer>
</main>
</body></html>`;
}

export const shiftHandover = new ShiftHandover();
