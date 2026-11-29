import { clientOf } from "../d365-records.js";
import { networkAlarms } from "../network-alarms.js";
import { networkTwin } from "../network-twin.js";
import { defineAction } from "../platform-actions.js";
import { qnbn } from "../qnbn.js";
import { CAUSES, PRODUCTS } from "../qnbn-data.js";
import { actorName, asPerson, clip, fail, fold, missionOf, operatorOf, plural, qar, top } from "./kit.js";

/**
 * The Telecommunications edition: the network now (the live twin and QNBN's records), its alarms and incidents, a
 * client's services and circuits, service orders and their journey, trouble tickets, and the NOC workforce's playbooks.
 * Reads come from the same records Ask's network tools read; orders and tickets are placed as the console places them.
 */

const TELECOM = ["telecom"];
const ID = /^[A-Z][A-Z0-9-]{2,24}$/;
const idOf = (value) => clip(value, 30).toUpperCase();
const when = (ms) => (ms == null ? null : new Date(ms).toISOString());

/** A client of QNBN by its ID, name or short name, or the reason there is none. */
function clientNamed(text) {
  const c = clientOf(text);
  if (!c) throw fail(400, `No QNBN client matches “${clip(text, 60)}”: use its ID (ACC-…), its name or its short name`);
  return c;
}

defineAction({
  id: "network.status",
  module: "Network",
  title: "Network status now",
  description: "The network now, from the live twin and QNBN's records: availability, circuits down or on their diverse route, what is wrong and the open incidents, open trouble tickets and their repair clocks, orders in flight and this quarter's regulator figures (R5, R6).",
  inputs: [],
  outputs: [
    { key: "kpis", label: "The network's figures", type: "object" },
    { key: "problems", label: "What is wrong now", type: "list" },
    { key: "incidents", label: "The latest incidents", type: "list" },
  ],
  risk: "read",
  permission: "view.operations",
  agentOp: null,
  editions: TELECOM,
  async run() {
    const s = networkTwin.summary();
    const o = qnbn.overview();
    const open = s.incidents.filter((i) => i.status !== "resolved");
    return {
      summary: `${s.kpis.availability}% of circuits up · ${plural(s.kpis.down, "circuit")} down, ${s.kpis.rerouted} on their diverse route · ${plural(open.length, "open incident")} · ${plural(o.tickets.open, "open ticket")}${o.tickets.overdue ? ` (${o.tickets.overdue} past the repair deadline)` : ""}`,
      data: {
        at: o.at,
        kpis: { ...s.kpis, availability30DaysPct: o.availability30, monthlyRecurringQar: o.mrcQar },
        problems: top(s.problems),
        impact: { down: s.impact.down, rerouted: s.impact.rerouted, criticalDown: s.impact.criticalDown, creditsAtRiskQar: s.impact.creditsAtRiskQar, cellsOffAir: s.impact.cellsOffAir, homesAffected: s.impact.homesAffected, clients: top(s.impact.clients, 12) },
        incidents: s.incidents,
        tickets: o.tickets,
        orders: o.orders,
        qos90Days: { r5: o.qos.r5.value, r5Target: o.qos.r5.target, r6: o.qos.r6.value, r6Target: o.qos.r6.target, creditsQar: o.qos.contractual.creditsQar },
      },
    };
  },
});

defineAction({
  id: "network.alarms",
  module: "Network",
  title: "Recent network alarms",
  description: "The NOC's alarm console: the raw alarms of the last minutes grouped into their root causes (each with its incident and the AI workforce's missions on it), and the monitoring alarms that started a runbook.",
  inputs: [{ key: "minutes", label: "Over the last", type: "integer", min: 5, max: 1_440, default: 60, help: "Minutes" }],
  outputs: [
    { key: "groups", label: "The root causes", type: "list" },
    { key: "latest", label: "The latest raw alarms", type: "list" },
  ],
  risk: "read",
  permission: "view.operations",
  agentOp: null,
  editions: TELECOM,
  async run(input) {
    const { alarmConsole } = await import("../noc/alarm-storm.js");
    const v = await alarmConsole({ minutes: input.minutes ?? 60 });
    const groups = top(v.groups).map((g) => ({ id: g.id, title: clip(g.title, 200), status: g.status, severity: g.severity, alarms: g.count, target: g.target, reasoning: clip(g.reasoning, 300), incident: g.incident ? { id: g.incident.id, title: g.incident.title, status: g.incident.status, missionId: g.incident.missionId } : null, missions: (g.missions ?? []).map((m) => ({ id: m.id, status: m.status })), lastAt: g.lastAt }));
    const latest = top(v.raw).map((a) => ({ id: a.id, at: a.at, severity: a.severity, source: a.sourceLabel ?? a.source, text: clip(a.text, 200), state: a.state, group: a.group ?? null }));
    const monitoring = top(networkAlarms.recent(), 10).map((a) => ({ id: a.id, at: a.at, severity: a.severity, text: clip(a.text, 200), channel: a.channelLabel, runbook: a.scenarioName, missionId: a.missionId, status: a.statusText }));
    return { summary: `${plural(v.stats.raw, "alarm")} in the last ${v.minutes} minutes → ${plural(v.stats.groups, "root cause")} (${v.stats.activeIncidents} active incident${v.stats.activeIncidents === 1 ? "" : "s"}, ${v.stats.noiseRemovedPct}% of the noise removed)`, data: { minutes: v.minutes, stats: { raw: v.stats.raw, groups: v.stats.groups, incidents: v.stats.incidents, activeIncidents: v.stats.activeIncidents, bySeverity: v.stats.bySeverity }, groups, latest, monitoring } };
  },
});

defineAction({
  id: "network.incident",
  module: "Network",
  title: "An incident's details",
  description: "A major incident as the NOC's war room has it: its stage, the restoration estimate, the circuits down and on their diverse route by client, the credits at stake, the crews and the client updates; or a past one from QNBN's records. Without an ID: the incidents open now and the latest restored.",
  inputs: [{ key: "id", label: "Incident", type: "text", max: 40, help: "Its ID (MI-…, or the war room's), or nothing for the open ones" }],
  outputs: [{ key: "incident", label: "The incident", type: "object" }],
  risk: "read",
  permission: "view.operations",
  agentOp: null,
  editions: TELECOM,
  async run(input) {
    const { warRoom } = await import("../noc/war-room.js");
    const id = input.id ? idOf(input.id) : "";
    const out = await warRoom.aiView(id ? { id } : {}, {});
    if (out.error) {
      // A major incident QNBN's records hold, when the war room no longer has it.
      const mi = id ? qnbn.incidents().find((i) => i.id === id) : null;
      if (!mi) throw fail(400, out.error);
      return { summary: `${mi.id} · ${clip(mi.title, 120)}: ${mi.restoredAt ? `restored after ${mi.durationH ?? "?"} h` : "open"}`, data: { incident: { id: mi.id, title: mi.title, cause: CAUSES[mi.cause] ?? mi.cause ?? null, cable: mi.segment ?? null, opened: when(mi.openedAt), restored: when(mi.restoredAt), hours: mi.durationH ?? null, servicesDown: mi.servicesDown ?? null, clients: mi.clients ?? null, creditsQar: mi.creditsQar ?? null } } };
    }
    const o = out.output ?? {};
    if (o.incident) {
      const i = o.incident;
      return { summary: `${i.id ?? id} · ${clip(i.title, 120)}: ${i.stage ?? i.status ?? "restored"}${i.eta ? ` · restoration expected ${i.eta}` : ""}`, data: { incident: i } };
    }
    return { summary: o.open?.length ? `${plural(o.open.length, "major incident")} open now: ${o.open.map((x) => x.id).join(", ")}` : `No major incident is open${o.recent?.length ? `; the latest restored: ${o.recent[0].id}` : ""}`, data: { open: o.open ?? [], recent: o.recent ?? [] } };
  },
});

defineAction({
  id: "client.services",
  module: "Network",
  title: "A client's services and circuits",
  description: "One QNBN client's fibre services (product, status, criticality, monthly charge, diverse route) and their circuits on the live network with their state now.",
  inputs: [
    { key: "client", label: "Client", type: "text", required: true, max: 80, help: "Its ID (ACC-…), name or short name" },
    { key: "status", label: "Services", type: "enum", options: [{ value: "active", label: "Active" }, { value: "pending", label: "Being delivered" }, { value: "ceased", label: "Ceased" }, { value: "all", label: "All" }], default: "active" },
  ],
  outputs: [
    { key: "services", label: "The services", type: "list" },
    { key: "circuits", label: "The circuits on the live network", type: "list" },
  ],
  risk: "read",
  permission: "view.crm",
  agentOp: "guest.read",
  editions: TELECOM,
  async run(input) {
    const c = clientNamed(input.client);
    const status = input.status ?? "active";
    const r = qnbn.services({ client: c.id, status: status === "all" ? "" : status, limit: 25 });
    const services = r.items.map((s) => ({ id: s.id, name: s.name, product: s.product, status: s.status, criticality: s.criticality, sla: s.sla, monthlyQar: s.mrc, diverseRoute: Boolean(s.protected || s.protection?.length), region: s.region ?? null }));
    const names = [c.name, c.short].map(fold);
    const mine = networkTwin.clients().filter((x) => names.some((n) => fold(x.client) === n || fold(x.client).includes(n) || n.includes(fold(x.client))));
    const circuits = top(mine.flatMap((x) => x.circuits)).map((id) => networkTwin.entity(`circuit:${id}`)).filter(Boolean).map((e) => ({ id: e.id, type: e.type ?? null, bandwidth: e.bandwidth ?? null, status: e.status ?? null, criticality: e.criticality ?? null, path: e.path ?? [], diverseRoute: e.protection ?? null }));
    return { summary: `${c.name}: ${plural(r.total, `${status === "all" ? "" : `${status} `}service`)}${circuits.length ? `, ${plural(circuits.length, "circuit")} on the live network (${circuits.filter((x) => x.status === "down").length} down)` : ""}`, data: { client: { id: c.id, name: c.name, short: c.short, sector: c.sector }, total: r.total, services, circuits } };
  },
});

defineAction({
  id: "order.create",
  module: "Network",
  title: "Create a service order",
  description: "Places a client's service order as the console does: the route's feasibility on the live network, the quote at the published tariffs and the committed ready-for-service date.",
  inputs: [
    { key: "client", label: "Client", type: "text", required: true, max: 80, help: "Its ID (ACC-…), name or short name" },
    { key: "product", label: "Product", type: "enum", options: Object.entries(PRODUCTS).map(([value, p]) => ({ value, label: p.name })), default: "P2P-2" },
    { key: "from", label: "From", type: "text", required: true, max: 80, help: "A central office, POP or customer site (its ID or name)" },
    { key: "to", label: "To", type: "text", required: true, max: 80 },
    { key: "connections", label: "Connections", type: "integer", min: 1, max: 48, default: 1 },
    { key: "title", label: "Title", type: "text", max: 200 },
  ],
  outputs: [
    { key: "orderId", label: "The order's number" },
    { key: "committed", label: "The committed ready-for-service date" },
    { key: "firstYearQar", label: "The first year's charges", type: "number" },
  ],
  risk: "write",
  permission: "missions.start",
  agentOp: "crm.write",
  editions: TELECOM,
  async run(input, ctx) {
    const c = clientNamed(input.client);
    const product = input.product ?? "P2P-2";
    if (ctx.practice) {
      const f = qnbn.feasibility({ from: input.from, to: input.to, product, connections: input.connections ?? 1, client: c.id });
      if (f.error) throw fail(400, f.error);
      return { summary: `Would place ${c.short}'s order for ${PRODUCTS[product].name}, ${f.from.name} ↔ ${f.to.name}: ${qar(f.quote.mrc)} a month (${qar(f.quote.firstYear)} the first year), ${f.leadTime}${f.feasible ? "" : " · no route on the network today"}`, data: { practice: true, ok: true, client: c.name, from: f.from.name, to: f.to.name, feasible: f.feasible, monthlyQar: f.quote.mrc, firstYearQar: f.quote.firstYear, leadTime: f.leadTime, permitsOnRoute: f.permits.length } };
    }
    const w = missionOf(ctx);
    const o = await qnbn.createOrder({ client: c.id, product, from: input.from, to: input.to, connections: input.connections ?? 1, title: input.title ?? "", by: actorName(ctx), channel: w ? `Mission ${w.id}` : ctx.agent ? "AI workforce" : "Console" });
    return { summary: `Placed ${o.id} for ${c.name}: ${clip(o.title, 120)} · committed ${new Date(o.committedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })} · ${qar(o.quoteQar)} the first year`, data: { orderId: o.id, title: o.title, stage: o.stage, committed: when(o.committedAt), monthlyQar: o.mrc, firstYearQar: o.quoteQar, atRisk: Boolean(o.atRisk) } };
  },
});

defineAction({
  id: "order.status",
  module: "Network",
  title: "A service order's status and journey",
  description: "Where a service order stands on its journey: its stage and gates, the committed and the predicted ready-for-service dates, what blocks it and who acts next, and its timeline.",
  inputs: [{ key: "id", label: "Order", type: "text", required: true, max: 30, placeholder: "SO-26-4100" }],
  outputs: [
    { key: "stage", label: "Its stage" },
    { key: "risk", label: "On track, at risk or late" },
    { key: "timeline", label: "Its timeline", type: "list" },
  ],
  risk: "read",
  permission: "view.crm",
  agentOp: "guest.read",
  editions: TELECOM,
  async run(input) {
    const { orderJourney } = await import("../noc/order-journey.js");
    const id = idOf(input.id);
    if (!ID.test(id)) throw fail(400, "Give the order's number, such as SO-26-4100");
    const j = orderJourney.journey(id);
    return {
      summary: `${j.id} · ${clip(j.title, 100)}: ${j.status === "completed" ? "delivered" : `stage ${j.stage}`} · ${j.riskText}`,
      data: {
        id: j.id,
        title: j.title,
        client: j.clientName,
        product: j.productName,
        status: j.status,
        stage: j.stage,
        gates: j.gates.map((g) => ({ gate: g.label, status: g.status, owner: g.owner?.name ?? null })),
        ordered: j.orderedAt,
        committed: j.committedAt,
        predicted: j.predictedAt,
        risk: j.risk,
        riskText: j.riskText,
        blockers: j.blockers.map((b) => ({ title: b.title, party: b.party?.name ?? null })),
        nextOwner: j.nextOwner ? { name: j.nextOwner.name, role: j.nextOwner.role ?? null, why: j.nextOwner.why ?? null } : null,
        timeline: top(j.timeline.slice(-25)).map((x) => ({ at: x.at, what: x.label, detail: x.detail ?? null })),
      },
    };
  },
});

defineAction({
  id: "ticket.create",
  module: "Network",
  title: "Open a trouble ticket",
  description: "Opens a trouble ticket on a client's fibre service, as the console does: its repair deadline follows the service's SLA profile, and a P1 or P2 is an outage the NOC's agents take on.",
  inputs: [
    { key: "service", label: "Service", type: "text", required: true, max: 30, help: "The service's ID (QN-…)" },
    { key: "priority", label: "Priority", type: "enum", options: ["P1", "P2", "P3", "P4"], default: "P3" },
    { key: "title", label: "Title", type: "text", required: true, max: 200 },
    { key: "description", label: "Description", type: "longtext", max: 800 },
    { key: "cause", label: "Cause (as far as known)", type: "enum", options: Object.entries(CAUSES).map(([value, label]) => ({ value, label })), default: "splice" },
  ],
  outputs: [
    { key: "ticketId", label: "The ticket's number" },
    { key: "repairDue", label: "Its repair deadline" },
  ],
  risk: "write",
  permission: "missions.start",
  agentOp: "crm.write",
  editions: TELECOM,
  async run(input, ctx) {
    const id = idOf(input.service);
    const s = ID.test(id) ? qnbn.service(id) : null;
    if (!s) throw fail(400, `There is no service ${clip(input.service, 30)}`);
    const priority = input.priority ?? "P3";
    if (ctx.practice) return { summary: `Would open a ${priority} ticket on ${s.id} (${s.clientName}): “${clip(input.title, 120)}”`, data: { practice: true, service: s.id, client: s.clientName, priority } };
    const t = await qnbn.openTicket({ service: s.id, priority, title: input.title, description: input.description ?? "", cause: input.cause ?? "splice", detectedBy: ctx.agent ? "AI workforce" : "Reported in the app", by: actorName(ctx) });
    return { summary: `Opened ${t.id} (${t.priority}) on ${s.id} for ${s.clientName}: repair due ${new Date(t.frtDueAt).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`, data: { ticketId: t.id, priority: t.priority, client: s.clientName, repairDue: when(t.frtDueAt), outage: Boolean(t.outage) } };
  },
});

defineAction({
  id: "playbook.start",
  module: "Network",
  title: "Start a NOC workforce playbook",
  description: "Hands a piece of work to the NOC's AI workforce: the playbook builds its mission from the live facts of the work's details, and the agents, people, partners and clients it needs take it on. The same work handed over twice within a minute is one mission.",
  inputs: [
    { key: "playbook", label: "Playbook", type: "text", required: true, max: 80, help: "Its ID or name, as Network operations › AI workforce lists them (for example noc.triage)" },
    { key: "args", label: "The work's details", type: "json", help: "What the playbook needs, for example { \"incident\": \"MI-26-0412\" } or { \"client\": \"Ooredoo\" }" },
  ],
  outputs: [{ key: "missionId", label: "The mission's ID" }],
  risk: "write",
  permission: "missions.start",
  agentOp: "handoff.start",
  editions: TELECOM,
  async run(input, ctx) {
    const { playbookList, startForContext } = await import("../noc/workforce.js");
    const { loadNoc } = await import("../noc/registry.js");
    await loadNoc();
    const all = playbookList();
    const key = clip(input.playbook, 80);
    const p = all.find((x) => x.id === key) ?? all.find((x) => fold(x.label) === fold(key));
    if (!p) throw fail(400, `The NOC workforce has no playbook “${key}”: ${all.slice(0, 12).map((x) => x.id).join(", ")}${all.length > 12 ? "…" : ""}`);
    const args = input.args && typeof input.args === "object" && !Array.isArray(input.args) ? input.args : {};
    if (ctx.practice) return { summary: `Would hand “${p.label}” to the AI workforce (${p.cast.map((a) => a.name).join(", ") || "its agents"})`, data: { practice: true, playbook: p.id, label: p.label, args } };
    const out = await startForContext({ playbook: p.id, args, by: ctx.identity ? operatorOf(ctx.identity) : actorName(ctx), asOperator: ctx.identity ? (fn) => asPerson(ctx, fn) : null });
    return { summary: `${out.existing ? "Already running" : "Handed to the AI workforce"}: “${p.label}” as mission ${out.missionId}`, data: { missionId: out.missionId, title: out.title, playbook: p.id, existing: Boolean(out.existing) }, link: `/?mission=${encodeURIComponent(out.missionId)}` };
  },
});
