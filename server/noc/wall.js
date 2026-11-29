// The NOC video wall (Telecommunications edition): everything the wall shows, in one response, refreshed every few
// seconds by the console. The national fibre network with each cable's status and live loss (the network twin), the
// incidents with their SLA and R6 clocks (the twin's faults and QNBN's P1/P2 tickets), the crews in the field, tonight's
// planned works, changes and freezes (the change calendar), the KPIs (P1/P2 open, MTTR today, 30-day availability, R6
// this quarter, digging near the trunks, the central offices' heat), the alarms and what the AI agents are doing.
// Other NOC modules and the platform's are read through guarded imports, so the wall still answers without them.
import { NETWORK, networkTwin } from "../network-twin.js";
import { qnbn } from "../qnbn.js";
import { CLIENTS, DAY, H, SLA, addWorkingHours, dohaDay, dohaMidnight } from "../qnbn-data.js";
import { changeCalendar, dohaDate, dohaTime } from "./changes.js";
import { nextSlot, onCallRoster, shiftAt, shiftHandover } from "./handover.js";

const byId = (list) => Object.assign(Object.create(null), Object.fromEntries(list.map((x) => [x.id, x])));
const SITE = byId(NETWORK.sites);
const SEGMENT = byId(NETWORK.segments);
const CLIENT = byId(CLIENTS);
const MAJOR = new Set(["trunk", "long-haul"]);
const WALL_BBOX = [50.72, 24.6, 51.7, 26.18];
const STATUS_RANK = { cut: 3, at_risk: 2, degraded: 1, ok: 0 };
const LINE_TONE = { cut: "cut", degraded: "warn", at_risk: "risk", ok: "focus" };
const FINAL = new Set(["completed", "rejected", "cancelled"]);
const clip = (text, max) => {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const ms = (v) => (typeof v === "number" ? v : v ? Date.parse(v) : NaN);
const iso = (t) => (Number.isFinite(t) ? new Date(t).toISOString() : null);
const round = (v, d = 1) => Math.round(v * 10 ** d) / 10 ** d;
const short = (t) => CLIENT[t.client]?.short ?? t.clientName ?? t.client;

// The slower figures (30-day availability, R6 this quarter, the permit register) are read once a minute.
let slow = { at: 0, value: null };
function slowFigures(records, now) {
  if (records === qnbn && slow.value && now - slow.at < 60_000) return slow.value;
  let availability30 = null;
  let r6 = null;
  try {
    availability30 = records.overview?.().availability30 ?? null;
  } catch {
    availability30 = null;
  }
  try {
    const q = records.qos?.();
    r6 = q ? { value: q.r6.value, target: q.r6.target, value48: q.r6.value2, target48: q.r6.target2, faults: q.r6.faults, from: q.from } : null;
  } catch {
    r6 = null;
  }
  const permits = (records.permits?.({ state: "active" }) ?? []).filter((p) => MAJOR.has(SEGMENT[p.segment]?.tier));
  const value = { availability30, r6, permits };
  if (records === qnbn) slow = { at: now, value };
  return value;
}

/** A monitoring alarm, whichever module listed it (the NOC's alarm console, or the platform's recent alarms). */
function alarmRows(source) {
  const list = Array.isArray(source) ? source : (source?.alarms ?? source?.items ?? source?.recent ?? source?.list ?? []);
  return (Array.isArray(list) ? list : []).slice(0, 14).map((a) => ({ id: a.id ?? a.alarmId ?? null, at: a.at ?? a.raisedAt ?? a.lastAt ?? null, clock: a.clock ?? null, severity: String(a.severity ?? a.level ?? "major").toLowerCase(), text: clip(a.text ?? a.title ?? a.summary ?? a.message ?? "", 170), status: clip(a.statusText ?? a.status ?? "", 90) || null, missionId: a.missionId ?? null, count: a.count ?? a.occurrences ?? null }));
}

async function alarmsNow() {
  const storm = await import("./alarm-storm.js").catch(() => null);
  try {
    const v = typeof storm?.alarmView === "function" ? await storm.alarmView() : null;
    const rows = v ? alarmRows(v) : [];
    if (rows.length || v) return { source: "NOC alarm console", items: rows, summary: v?.summary ?? v?.kpis ?? null };
  } catch {
    // The alarm console is another module: without it the platform's recent alarms stand in.
  }
  const mod = await import("../network-alarms.js").catch(() => null);
  try {
    return { source: "Monitoring alarms", items: alarmRows(mod?.networkAlarms?.view?.().recent ?? []), summary: null };
  } catch {
    return { source: "Monitoring alarms", items: [], summary: null };
  }
}

async function agentsNow() {
  const [flows, personas, access] = await Promise.all([import("../workflows.js").catch(() => null), import("../personas.js").catch(() => null), import("../agent-access.js").catch(() => null)]);
  const agents = personas?.AGENTS ?? {};
  let list = [];
  try {
    list = flows?.workflows?.list?.() ?? [];
  } catch {
    list = [];
  }
  const running = list.filter((w) => !FINAL.has(w.status));
  const today = dohaDay(Date.now());
  const done = list.filter((w) => w.status === "completed" && dohaDay(Date.parse(w.updatedAt ?? w.createdAt)) === today);
  let approvals = 0;
  try {
    approvals = (access?.agentAccess?.pending?.() ?? []).filter((r) => !r.practice).length;
  } catch {
    approvals = 0;
  }
  return {
    running: running.length,
    completedToday: done.length,
    approvals,
    missions: running.slice(0, 8).map((w) => ({ id: w.id, label: clip(w.label, 70), title: clip(w.title || w.label, 110), lead: agents[w.lead]?.name ?? w.lead, leadTitle: agents[w.lead]?.title ?? null, status: w.status, statusText: clip(w.statusText, 120), clock: w.clock ?? null, practice: Boolean(w.data?.autopilot) })),
  };
}

/** The national network on the wall's map: trunks and long-haul coloured by status, any other cable not healthy, the reroutes, the central offices, the faults and the digging near the trunks. */
function networkMap(view, sensors, permits) {
  const lines = [];
  for (const s of view.segments) {
    if (!MAJOR.has(s.tier) && s.status === "ok") continue;
    lines.push({ id: s.id, points: s.points, tone: LINE_TONE[s.status] ?? "focus", label: s.status === "ok" ? null : s.id, dashed: s.status === "at_risk" });
  }
  for (const r of view.reroutes ?? []) if (r.points?.length > 1) lines.push({ id: `RR-${r.incident}`, points: r.points, tone: "reroute", label: "diverse route", dashed: true });
  const points = [];
  for (const site of view.sites.filter((x) => ["co", "landing"].includes(x.kind))) {
    const v = sensors[site.id] ?? {};
    const tone = site.status === "battery" || v.mains === false ? "bad" : v.temperature >= 26 ? "warn" : "info";
    points.push({ id: site.id, lat: site.lat, lon: site.lon, kind: "site", tone, label: site.name.replace(" (GBI)", ""), detail: `${v.temperature ?? "–"} °C · ${v.mains === false ? `on batteries ${v.battery}%` : "mains"} · load ${v.load ?? "–"}%`, pulse: tone === "bad" });
  }
  for (const i of (view.incidents ?? []).filter((x) => x.status !== "resolved")) if (Number.isFinite(i.lat) && Number.isFinite(i.lon)) points.push({ id: i.id, lat: i.lat, lon: i.lon, kind: "fault", tone: ["cut", "power"].includes(i.kind) ? "bad" : "warn", label: i.title, pulse: true });
  for (const p of permits.filter((x) => x.risk >= 0.7).slice(0, 10)) points.push({ id: p.id, lat: p.lat, lon: p.lon, kind: "permit", tone: p.risk >= 0.85 ? "bad" : "warn", label: p.id, detail: `${p.holder} · ${p.distanceM} m from ${p.segment} · risk ${Math.round(p.risk * 100)}%` });
  return {
    type: "map",
    title: "National fibre network · live",
    bbox: WALL_BBOX,
    lines,
    points,
    rings: [],
    legend: [
      { tone: "focus", label: "Trunk and long-haul healthy" },
      { tone: "warn", label: "Degrading" },
      { tone: "risk", label: "Excavation risk" },
      { tone: "cut", label: "Cut" },
      { tone: "reroute", label: "Diverse route" },
      { tone: "warn", label: "Digging near a trunk", kind: "permit" },
    ],
  };
}

/** The AI workforce on shift for the wall (server/noc/handover-workforce.js): agents working, people waiting, partners engaged and the latest outcome. */
async function workforceNow(now) {
  try {
    const mod = await import("./handover-workforce.js");
    return await mod.wallPanel({ now });
  } catch {
    return null;
  }
}

/** Everything the NOC video wall shows, now. `twin` and `records` stand in for the network twin and QNBN's records. */
export async function wallView({ now = Date.now(), twin = networkTwin, records = qnbn } = {}) {
  const view = twin.view();
  const sensors = twin.live?.()?.sensors ?? {};
  const figures = slowFigures(records, now);

  // The fibre: every cable with its status and live loss; the trunks and long-haul ranked for the panel.
  const cables = view.segments.map((s) => ({ id: s.id, name: s.name, tier: s.tier, ring: s.ring, fibres: s.fibres, lengthKm: s.lengthKm, status: s.status, faultKm: s.faultKm ?? null, circuits: s.circuits, critical: s.critical, loss: sensors[s.id]?.lossDbPerKm ?? null, das: sensors[s.id]?.das ?? null, traffic: sensors[s.id]?.traffic ?? null }));
  const count = (st) => cables.filter((c) => c.status === st).length;
  const fibre = {
    total: cables.length,
    routeKm: view.kpis?.routeKm ?? Math.round(cables.reduce((s, c) => s + c.lengthKm, 0)),
    ok: count("ok"),
    cut: count("cut"),
    degraded: count("degraded"),
    atRisk: count("at_risk"),
    circuits: { total: view.kpis?.circuits ?? NETWORK.circuits.length, down: view.kpis?.down ?? 0, rerouted: view.kpis?.rerouted ?? 0, availability: view.kpis?.availability ?? null },
    cables: cables.filter((c) => MAJOR.has(c.tier) || c.status !== "ok").sort((a, b) => STATUS_RANK[b.status] - STATUS_RANK[a.status] || (b.loss ?? 0) - (a.loss ?? 0)),
  };

  // Incidents and their SLA clocks: the twin's faults (with QNBN's major incident), then the P1/P2 tickets.
  const open = (records.tickets?.({ status: "open", limit: 400 })?.items ?? []).filter((t) => ms(t.openedAt) <= now);
  const openIds = new Set(open.map((t) => t.id));
  const majors = (records.incidents?.() ?? []).filter((i) => i.status === "open");
  const incidents = (view.incidents ?? [])
    .filter((i) => i.status !== "resolved")
    .map((i) => {
      const mi = majors.find((m) => m.twinId === i.id);
      const kids = mi ? open.filter((t) => t.incident === mi.id) : [];
      const due = kids.map((t) => ms(t.frtDueAt)).filter(Number.isFinite);
      const opened = ms(i.at);
      return { id: i.id, ref: mi?.id ?? i.id, source: "twin", kind: i.kind, label: i.label, title: i.title, target: i.target, openedAt: i.at, slaDueAt: due.length ? iso(Math.min(...due)) : iso(opened + 6 * H), r6DueAt: iso(addWorkingHours(opened, SLA.frtWorkingHours)), priority: ["cut", "power"].includes(i.kind) ? "P1" : "P2", clients: i.impact?.clients?.length ?? kids.length, down: i.impact?.down?.length ?? 0, rerouted: i.impact?.rerouted?.length ?? 0, tickets: kids.length, missionId: i.missionId ?? mi?.missionId ?? null };
    });
  const tickets = open
    .filter((t) => ["P1", "P2"].includes(t.priority) && t.outage && !t.excused)
    .map((t) => ({ id: t.id, ref: t.incident ?? t.id, source: "ticket", priority: t.priority, client: short(t), title: clip(t.title, 120), segment: t.segment ?? null, openedAt: t.openedAt, slaDueAt: t.frtDueAt, r6DueAt: iso(addWorkingHours(ms(t.openedAt), SLA.frtWorkingHours)), profile: t.slaProfile ?? "Standard", incident: t.incident ?? null, expectedRestoreAt: t.expectedRestoreAt ?? null }))
    .sort((a, b) => ms(a.slaDueAt) - ms(b.slaDueAt));

  // Crews in the field (QNBN's field jobs, their state now) and who is on call.
  const shift = shiftAt(now);
  const jobs = (records.jobs?.({ days: 3 }) ?? [])
    .filter((j) => ms(j.dispatchedAt) <= now)
    .map((j) => {
      const state = (j.ticket && !openIds.has(j.ticket)) || ms(j.completedAt) <= now ? "done" : ms(j.arrivedAt) <= now ? "on site" : "travelling";
      return { id: j.id, crew: j.crew, contractor: j.contractor ?? null, type: j.type, state, region: j.region ?? null, segment: j.segment ?? null, ticket: j.ticket ?? j.order ?? null, kind: j.kind, dispatchedAt: j.dispatchedAt, arrivedAt: j.arrivedAt ?? null, etaAt: state === "travelling" ? (j.arrivedAt ?? iso(ms(j.dispatchedAt) + (j.travelMin ?? 40) * 60_000)) : null };
    })
    .filter((j) => j.state !== "done")
    .sort((a, b) => (a.state === "on site" ? 0 : 1) - (b.state === "on site" ? 0 : 1) || ms(b.dispatchedAt) - ms(a.dispatchedAt));
  const crews = { field: jobs.slice(0, 12), onSite: jobs.filter((j) => j.state === "on site").length, travelling: jobs.filter((j) => j.state === "travelling").length, roster: onCallRoster(shift.kind) };

  // Tonight's works and freezes (the change calendar).
  let tonight = null;
  try {
    const t = changeCalendar.tonight({ now, records });
    tonight = { night: t.night, label: t.label, items: t.items.map((i) => ({ id: i.id, source: i.source, type: i.type, title: i.title, where: i.where, window: i.window, start: i.start, end: i.end, status: i.status, worst: i.worst, segment: i.segment, site: i.site, clients: i.clientCount, servicesDown: i.servicesDown })), conflicts: t.conflicts.map((c) => ({ id: c.id, severity: c.severity, label: c.label, title: c.title, reason: c.reason, advice: c.advice, items: c.items })), freezes: t.freezes.map((f) => ({ id: f.id, title: f.title, window: f.window, scope: f.scope, active: f.active })) };
  } catch (error) {
    tonight = { error: error.message, items: [], conflicts: [], freezes: [] };
  }

  // The KPIs.
  const midnight = dohaMidnight(dohaDay(now));
  const resolved = (records.tickets?.({ status: "resolved", days: 8, limit: 400 })?.items ?? []).filter((t) => t.outage && !t.excused && ms(t.restoredAt) <= now);
  const mean = (list) => (list.length ? round(list.reduce((s, t) => s + (ms(t.restoredAt) - ms(t.openedAt)) / H, 0) / list.length, 1) : null);
  const today = resolved.filter((t) => ms(t.restoredAt) >= midnight);
  const plant = NETWORK.sites.filter((x) => x.kind === "co").map((x) => ({ id: x.id, name: x.name, temperature: sensors[x.id]?.temperature ?? null, battery: sensors[x.id]?.battery ?? null, mains: sensors[x.id]?.mains ?? true, load: sensors[x.id]?.load ?? null, status: view.sites.find((y) => y.id === x.id)?.status ?? "ok" }));
  const hottest = [...plant].filter((p) => Number.isFinite(p.temperature)).sort((a, b) => b.temperature - a.temperature)[0] ?? null;
  const temps = plant.map((p) => p.temperature).filter(Number.isFinite);
  const digging = figures.permits.filter((p) => p.distanceM <= 30);
  const kpis = {
    p1Open: open.filter((t) => t.priority === "P1").length,
    p2Open: open.filter((t) => t.priority === "P2").length,
    openTickets: open.length,
    mttrToday: mean(today) ?? null,
    mttrBasis: today.length ? `${today.length} repairs today` : null,
    mttr7d: mean(resolved),
    availability30: figures.availability30,
    r6: figures.r6,
    digging: { nearTrunks: digging.length, highRisk: digging.filter((p) => p.risk >= 0.7).length, dasAlarms: fibre.atRisk, closest: digging.sort((a, b) => a.distanceM - b.distanceM)[0] ? { id: digging[0].id, holder: digging[0].holder, segment: digging[0].segment, distanceM: digging[0].distanceM } : null },
    coHeat: { max: hottest?.temperature ?? null, site: hottest?.name ?? null, avg: temps.length ? round(temps.reduce((s, t) => s + t, 0) / temps.length, 1) : null, onBatteries: plant.filter((p) => p.status === "battery" || p.mains === false).length, sites: plant },
  };

  const [alarms, agents, workforce] = await Promise.all([alarmsNow(), agentsNow(), workforceNow(now)]);
  const up = nextSlot(now);
  const latest = shiftHandover.latest();
  return {
    at: iso(now),
    doha: { time: dohaTime(now), date: dohaDate(now), day: dohaDay(now) },
    shift: { kind: shift.kind, label: shift.label, crew: shift.manager.crew, manager: shift.manager.name, start: iso(shift.start), end: iso(shift.end), nextHandover: { at: iso(up.at), incoming: up.incoming.manager.name, crew: up.incoming.manager.crew }, lastHandover: latest ? { id: latest.id, label: latest.slot.label, acknowledged: Boolean(latest.ack), by: latest.ack?.by ?? null } : null },
    fibre,
    map: networkMap(view, sensors, figures.permits),
    incidents,
    tickets: tickets.slice(0, 12),
    crews,
    tonight,
    kpis,
    alarms,
    agents,
    workforce,
  };
}
