// The AI's views of the AI workforce (query_network's `workforce` and `service_lines`, read by server/noc/registry.js),
// so Ask and the AI Orchestrator can answer "what did the agents do today?", "who is Reem working with?" or "how is the
// UGN line doing?" from the live missions and QNBN's records.
import { barsOf, kpiTiles } from "../visuals.js";
import { CLIENTS } from "../qnbn-data.js";
import { workflows } from "../workflows.js";
import { agentCard, agentKey, agentsIn, isAgent, missionCard, sentenceOf, serviceOfMission, summaryOf, valueQar, valueText } from "./workforce.js";
import { allServiceKpis, clientOf, SERVICE_LINES, serviceLine } from "./services.js";

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
function columnsOf(rows) {
  return Object.keys(rows[0] ?? {}).map((name) => {
    const values = rows.map((r) => r[name]).filter((v) => v != null && v !== "");
    const type = !values.length ? "string" : values.every((v) => typeof v === "number") ? (values.every(Number.isInteger) ? "int" : "real") : values.every((v) => typeof v === "boolean") ? "bool" : values.every((v) => typeof v === "string" && ISO.test(v)) ? "datetime" : "string";
    return { name, type };
  });
}
const table = (title, rows, more = {}) => (rows.length ? { type: "table", title, columns: columnsOf(rows), rows, ...more } : null);
const text = (ctx, value, max = 160) => (typeof ctx?.data === "function" ? ctx.data(value, max) : String(value ?? "").slice(0, max));
const lower = (v) => String(v ?? "").toLowerCase().trim();
const qar = (n) => `QAR ${Math.round(n ?? 0).toLocaleString("en-US")}`;
const pct = (v, d = 1) => (v == null ? "n/a" : `${(v * 100).toFixed(d)}%`);
const plural = (n, word, many = `${word}s`) => `${Number(n).toLocaleString("en-US")} ${n === 1 ? word : many}`;
const DAY = 86_400_000;
const FINAL = new Set(["completed", "rejected", "cancelled"]);
const dohaMidnight = (ms) => Date.parse(`${new Date(ms + 3 * 3_600_000).toISOString().slice(0, 10)}T00:00:00Z`) - 3 * 3_600_000;
const STATUS = { running: (c) => !FINAL.has(c.status) && !["needs_attention", "failed"].includes(c.status), completed: (c) => c.status === "completed", waiting: (c) => c.waiting.some((w) => w.actions), attention: (c) => ["needs_attention", "failed"].includes(c.status) };

async function workforceView(args, ctx) {
  const now = Date.now();
  const days = Math.max(1, Math.min(365, Number(args.days) || 1));
  const from = dohaMidnight(now) - (days - 1) * DAY;
  let list = workflows.list().filter((w) => Date.parse(w.createdAt) >= from);
  const id = String(args.id ?? "").trim();
  const asked = [];
  // One mission, in full.
  if (/^WF-/i.test(id)) {
    const w = workflows.get(id.toUpperCase()) ?? workflows.get(id);
    if (!w) return { error: `No mission ${id}` };
    const c = missionCard(w);
    const ref = ctx.cite({ label: `AI workforce · Mission ${c.id}`, title: `${c.id} · ${text(ctx, c.title, 100)}`, detail: `${c.statusText} · led by ${c.lead?.name ?? "an agent"}${c.value ? ` · ${valueText(c.value)}` : ""}` });
    const steps = c.steps.map((s) => ({ step: text(ctx, s.title, 120), status: s.status, who: s.actor.kind === "agent" ? s.actor.name : `${s.actor.name}${s.actor.org && s.actor.org !== s.actor.name ? ` (${s.actor.org})` : ""}`, kind: s.actor.kind, detail: s.detail ? text(ctx, s.detail, 200) : null, at: s.at }));
    return {
      output: { ref, mission: { id: c.id, title: text(ctx, c.title, 140), status: c.status, statusText: text(ctx, c.statusText, 200), lead: c.lead?.name, context: c.context ? { kind: c.context.kind, id: c.context.id, label: text(ctx, c.context.label, 120), service: c.context.service } : null, startedAt: c.startedAt, cast: { agents: c.cast.agents.map((a) => `${a.name} (${a.role})`), people: c.cast.people.map((p) => `${p.name}${p.role ? `, ${p.role}` : ""}`), partners: c.cast.partners.map((p) => p.org ?? p.name), clients: c.cast.customers.map((x) => x.org ?? x.name) }, waiting: c.waiting.map((x) => ({ kind: x.kind, who: x.who, what: text(ctx, x.title, 160) })), value: c.value, sentence: sentenceOf(c) }, steps },
      rows: steps.length,
      visuals: [table(`Mission ${c.id}: the steps and who acts on each`, steps.map((s) => ({ Step: s.step, Status: s.status, Who: s.who })))].filter(Boolean),
      args: c.id,
    };
  }
  if (id) {
    const key = agentKey(id);
    if (isAgent(id)) {
      list = list.filter((w) => agentsIn(w).has(key));
      asked.push(agentCard(key).name);
    } else {
      list = list.filter((w) => String(w.data?.context?.id ?? "") === id || lower(w.data?.context?.label).includes(lower(id)));
      asked.push(id);
    }
  }
  if (args.client) {
    const c = clientOf(args.client) ?? CLIENTS.find((x) => lower(x.name).includes(lower(args.client)));
    if (c) {
      list = list.filter((w) => {
        const card = missionCard(w);
        return card.context?.client === c.id || card.cast.customers.some((x) => x.org === c.name) || lower(card.title).includes(lower(c.short));
      });
      asked.push(c.short);
    }
  }
  if (args.search) {
    const words = lower(args.search).split(/\s+/).filter(Boolean);
    list = list.filter((w) => words.every((x) => lower(`${w.title} ${w.data?.context?.label ?? ""} ${w.data?.context?.id ?? ""} ${w.statusText}`).includes(x)));
    asked.push(`“${String(args.search).slice(0, 40)}”`);
  }
  const sum = summaryOf(list, { now, notable: 10 });
  const filter = STATUS[lower(args.status)] ?? null;
  const cards = list.map(missionCard).filter((c) => !filter || filter(c));
  const window = days === 1 ? "today" : `the last ${days} days`;
  const ref = ctx.cite({
    label: "AI workforce · missions",
    title: `${window[0].toUpperCase()}${window.slice(1)}${asked.length ? ` (${asked.join(", ")})` : ""}: ${plural(sum.totals.missions, "mission")}, ${sum.totals.running} running, ${sum.totals.completed} completed`,
    detail: [sum.totals.waitingOnPeople ? `${plural(sum.totals.waitingOnPeople, "mission")} waiting for a person` : null, sum.valueQar ? `${qar(sum.valueQar)} delivered` : null, sum.cast.partners.length ? `with ${sum.cast.partners.map((p) => p.org ?? p.name).slice(0, 4).join(", ")}` : null].filter(Boolean).join(" · ") || "No missions yet",
  });
  const missions = cards.slice(0, 15).map((c) => ({ id: c.id, title: text(ctx, c.title, 120), status: c.status, lead: c.lead?.name ?? null, agents: c.cast.agents.map((a) => a.name), people: c.cast.people.map((p) => p.name), partners: c.cast.partners.map((p) => p.org ?? p.name), clients: c.cast.customers.map((x) => x.org ?? x.name), service: c.service, waitingFor: c.waiting[0]?.who ?? null, valueQar: valueQar(c.value), sentence: text(ctx, sentenceOf(c), 300) }));
  const busy = sum.byAgent.filter((a) => a.running || a.completed);
  return {
    output: {
      ref,
      window,
      totals: sum.totals,
      value: sum.value,
      valueText: valueText(sum.value) || "nothing completed yet",
      valueInFlight: sum.valueInFlight,
      agents: busy.map((a) => ({ name: a.name, role: a.role, running: a.running, completed: a.completed, now: a.now ? text(ctx, a.now, 140) : null })),
      people: sum.cast.people.map((p) => `${p.name}${p.role ? `, ${p.role}` : ""}`),
      partners: sum.cast.partners.map((p) => p.org ?? p.name),
      clients: sum.cast.customers.map((c) => c.org ?? c.name),
      byService: sum.byService.filter((s) => s.running || s.completed).map((s) => ({ line: s.name, running: s.running, completed: s.completed, valueQar: s.valueQar })),
      missions,
    },
    rows: cards.length,
    visuals: [
      kpiTiles(`The AI workforce ${window}`, [
        { label: "Missions running", value: sum.totals.running, tone: "ai" },
        { label: "Completed", value: sum.totals.completed, tone: "ok" },
        { label: "Waiting for a person", value: sum.totals.waitingOnPeople, tone: sum.totals.waitingOnPeople ? "warn" : "ok" },
        { label: "Value delivered", value: sum.valueQar, format: "qar", tone: "ok", hint: valueText(sum.value) || null },
        { label: "Hours returned", value: sum.value.hoursReturned, format: "num1", tone: "info" },
        { label: "Partners and clients", value: sum.cast.partners.length + sum.cast.customers.length, tone: "info" },
      ]),
      barsOf("Missions by agent", busy.map((a) => [a.name, a.running + a.completed]), { label: "Agent", value: "Missions" }),
      table(
        "Missions",
        missions.map((m) => ({ Mission: m.title, Lead: m.lead, Status: m.status, With: [...m.partners, ...m.people].slice(0, 3).join(", "), ValueQar: m.valueQar })),
        { formats: { ValueQar: "qar" } },
      ),
    ].filter(Boolean),
    args: [window, ...asked, args.status ? lower(args.status) : null].filter(Boolean).join(" · "),
  };
}

async function serviceLinesView(args, ctx) {
  const now = Date.now();
  const kpis = allServiceKpis({ now });
  const q = lower(args.id ?? args.search);
  const line = q ? (serviceLine(q) ?? SERVICE_LINES.find((l) => lower(`${l.id} ${l.name} ${l.short} ${l.products.join(" ")}`).includes(q)) ?? null) : null;
  const from = dohaMidnight(now);
  const today = workflows.list().filter((w) => Date.parse(w.createdAt) >= from);
  if (line) {
    const k = kpis[line.id];
    const mine = today.filter((w) => serviceOfMission(w) === line.id).map(missionCard);
    const stages = line.stages.map((s) => ({ stage: s.name, what: s.what, who: s.actors.map((a) => (a.kind === "agent" ? a.name : `${a.name}${a.kind === "partner" ? " (partner)" : a.kind === "customer" ? " (client)" : ""}`)).join(", ") }));
    const ref = ctx.cite({ label: `QNBN service line · ${line.name}`, title: `${line.name}: ${plural(k.activeServices, "active service")}, ${qar(k.mrcQar)} a month`, detail: `${plural(k.clients, "client")} · availability ${k.availability30 ?? "n/a"}% over 30 days · R5 ${pct(k.r5)} · R6 ${pct(k.r6)} · ${k.ordersInFlight} orders in flight (${k.ordersLate} late) · ${qar(k.atRiskQar)} a month at risk` });
    return {
      output: { ref, line: { id: line.id, name: line.name, promise: line.promise, products: line.products, clients: line.clients.map((id) => clientOf(id)?.short ?? id) }, kpis: k, stages, playbooks: line.playbooks, today: { running: mine.filter((c) => !FINAL.has(c.status)).length, completed: mine.filter((c) => c.status === "completed").length, missions: mine.slice(0, 8).map((c) => ({ id: c.id, title: text(ctx, c.title, 120), status: c.status, sentence: text(ctx, sentenceOf(c), 260) })) } },
      rows: line.stages.length,
      visuals: [
        kpiTiles(line.name, [
          { label: "Active services", value: k.activeServices, hint: plural(k.clients, "client") },
          { label: "Monthly revenue", value: k.mrcQar, format: "qar", tone: "info" },
          { label: "Availability (30 days)", value: k.availability30, format: "num2", unit: "%", tone: k.availability30 >= 99.9 ? "ok" : "warn" },
          { label: "Orders in flight", value: k.ordersInFlight, hint: `${k.ordersLate} late`, tone: k.ordersLate ? "warn" : "ok" },
          { label: "Open trouble tickets", value: k.ticketsOpen, tone: k.ticketsOpen ? "warn" : "ok" },
          { label: "At risk a month", value: k.atRiskQar, format: "qar", tone: k.atRiskQar ? "bad" : "ok" },
        ]),
        table(`${line.short}: how QNBN delivers it, and who acts`, stages.map((s) => ({ Stage: s.stage, Who: s.who }))),
      ].filter(Boolean),
      args: line.id,
    };
  }
  const rows = SERVICE_LINES.map((l) => {
    const mine = today.filter((w) => serviceOfMission(w) === l.id);
    // What the AI workforce delivered for the line today: revenue protected and recovered, credits avoided (QAR).
    const valueToday = mine.map(missionCard).filter((c) => c.status === "completed").reduce((s, c) => s + valueQar(c.value), 0);
    return { line: l, k: kpis[l.id], missions: mine.length, valueToday };
  });
  const total = rows.reduce((s, r) => s + r.k.mrcQar, 0);
  const ref = ctx.cite({ label: "QNBN service lines", title: `${SERVICE_LINES.length} service lines: ${qar(total)} a month`, detail: rows.map((r) => `${r.line.short} ${qar(r.k.mrcQar)}`).join(" · ") });
  return {
    output: { ref, lines: rows.map((r) => ({ id: r.line.id, name: r.line.name, promise: r.line.promise, clients: r.k.clients, activeServices: r.k.activeServices, mrcQar: r.k.mrcQar, availability30: r.k.availability30, r5: r.k.r5, r6: r.k.r6, ordersInFlight: r.k.ordersInFlight, ordersLate: r.k.ordersLate, ticketsOpen: r.k.ticketsOpen, atRiskQar: r.k.atRiskQar, missionsToday: r.missions, valueDeliveredTodayQar: r.valueToday })) },
    rows: rows.length,
    visuals: [
      barsOf("Monthly revenue by service line", rows.map((r) => [r.line.short, r.k.mrcQar]), { label: "Service line", value: "MonthlyQar", format: "qar" }),
      table("QNBN's service lines", rows.map((r) => ({ Line: r.line.name, Clients: r.k.clients, Services: r.k.activeServices, MonthlyQar: r.k.mrcQar, AvailabilityPct: r.k.availability30, OrdersLate: r.k.ordersLate, AtRiskQar: r.k.atRiskQar, MissionsToday: r.missions, DeliveredTodayQar: r.valueToday })), { formats: { MonthlyQar: "qar", AtRiskQar: "qar", DeliveredTodayQar: "qar" } }),
    ].filter(Boolean),
    args: "all lines",
  };
}

export const views = {
  workforce: {
    describe: "workforce: what QNBN's AI workforce did and is doing (today by default; days = the last N days): missions running, completed and waiting for a person, which agents worked with which QNBN people, partners' agents (Ashghal, Gulf FiberWorks, the operators' NOCs, Kahramaa, the CRA) and clients, what each agent is doing now and the value delivered (revenue protected and recovered, credits avoided, days saved, hours returned), in total and by service line (byService); id = an agent (e.g. Reem), a mission WF-… or the work it is about (a cable, an order); client, search and status (running, completed, waiting, attention) narrow it",
    run: workforceView,
  },
  service_lines: {
    describe: "service_lines: QNBN's seven service lines (Unified Government Network, operators' wholesale and 5G backhaul, enterprise connectivity, private fibre networks, colocation, fibre to homes and buildings, international capacity through GBI): each one's promise, live KPIs (clients, active services, monthly revenue, orders in flight and late, open tickets, 30-day availability, R5 supply and R6 repair, revenue at risk), how QNBN delivers it end to end with who acts at each stage, and today's AI missions for it with the value they delivered (compare the lines: which delivered the most today); id or search = one line (e.g. ugn, colocation)",
    run: serviceLinesView,
  },
};
