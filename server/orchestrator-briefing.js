import { hotelClock } from "./clock.js";
import { industry } from "./industry.js";
import { networkTwin } from "./network-twin.js";
import { qnbn } from "./qnbn.js";
import { CLIENTS } from "./qnbn-data.js";
import { reservations } from "./reservations.js";
import { workflows } from "./workflows.js";
import { fleet } from "./fleet.js";
import { kpiTiles } from "./visuals.js";
import { networkVisuals } from "./visuals-network.js";

/**
 * The situation brief a new conversation with the AI Orchestrator opens on: the live picture of the business (KPI tiles,
 * the network on a map or the nights ahead), and the few things that need a person's attention now, each with the
 * question that starts the conversation about it. Read from the live systems on every call; no model involved.
 */

const SHORT = Object.fromEntries(CLIENTS.map((c) => [c.id, c.short]));
const WAITING = new Set(["awaiting_approval", "needs_attention"]);
const round = (v, d = 1) => Math.round(v * 10 ** d) / 10 ** d;
const qarShort = (n) => (n >= 1e6 ? `QAR ${round(n / 1e6, 1)}M` : n >= 1e4 ? `QAR ${Math.round(n / 1e3)}k` : `QAR ${Math.round(n).toLocaleString("en-US")}`);
const plural = (n, word, many = `${word}s`) => `${Number(n).toLocaleString("en-US")} ${n === 1 ? word : many}`;
const day = (iso) => (iso ? new Date(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Qatar" }) : "");
// A mention the orchestrator reads (and the console shows as a chip).
const entity = (type, id, label = id) => `@[${label}](entity:${type}:${id})`;
// Decisions the Decision Room prepared that wait for a person: first in what needs attention, a click from the room.
const decisionItems = (decisions = []) =>
  decisions.slice(0, 2).map((d) => ({
    tone: "ai",
    kind: "decision",
    title: `Decision ready: ${d.title}`,
    detail: `The agents recommend option ${d.recommendation ?? "?"}${d.confidence != null ? ` (${Math.round(d.confidence * 100)}% confident)` : ""} · you decide`,
    ask: `Brief me on the decision about ${d.title}: the options, what each costs and what the agents recommend.`,
    open: { view: "decisions", section: d.id },
  }));

function greetingFor(identity) {
  const [h] = String(hotelClock.hhmm?.() ?? "12:00")
    .split(":")
    .map(Number);
  const part = h < 5 ? "Good evening" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
  const name = String(identity?.name ?? "").trim();
  // An account named after its role ("System Administrator") is greeted without a name.
  const first = name && !/\b(admin|administrator|system|operator|service|account|user|test)\b/i.test(name) ? name.split(/\s+/)[0] : "";
  return first ? `${part}, ${first}` : part;
}

function telecom(identity, decisions) {
  const k = networkTwin.kpis();
  const view = networkTwin.view();
  const open = view.incidents.filter((i) => i.status !== "resolved");
  const o = qnbn.overview();
  const complaints = qnbn.complaints({ open: true, limit: 200 });
  const billing = qnbn.billing({});
  const risky = qnbn
    .permits({ state: "active" })
    .filter((p) => (p.risk ?? 0) >= 0.6)
    .sort((a, b) => b.risk - a.risk);
  const works = qnbn.works({ upcoming: true, limit: 20 }).items;
  const tiles = kpiTiles("The network and the business now", [
    { label: "Availability (30 days)", value: o.availability30, format: "pct", tone: o.availability30 >= 99.9 ? "ok" : "warn", hint: `${k.cables} cables · ${k.routeKm.toLocaleString("en-US")} route km` },
    { label: "Open incidents", value: k.openIncidents, tone: k.openIncidents ? "bad" : "ok", hint: k.openIncidents ? `${k.down} circuits down · ${k.rerouted} rerouted` : "every cable lit" },
    { label: "Open trouble tickets", value: o.tickets.open, tone: o.tickets.byPriority?.P1 ? "bad" : o.tickets.open ? "warn" : "ok", hint: Object.entries(o.tickets.byPriority ?? {}).filter(([, n]) => n).map(([p, n]) => `${n} ${p}`).join(" · ") || null },
    { label: "Open complaints", value: complaints.open, tone: complaints.escalated ? "bad" : complaints.open ? "warn" : "ok", hint: `${complaints.escalated} escalated · ${complaints.overdue} past 10 working days` },
    { label: "Overdue receivables", value: billing.overdueQar, format: "qar", tone: billing.overdueQar ? "warn" : "ok", hint: `${plural(billing.overdueInvoices, "invoice")} · DSO ${billing.dsoDays} days` },
    { label: "Digging to watch", value: risky.length, tone: risky.length ? "warn" : "ok", hint: "active dig permits, risk 60% or more" },
  ]);
  const map = networkVisuals().find((v) => v.type === "map") ?? null;
  const attention = decisionItems(decisions);
  for (const i of open.slice(0, 2)) {
    const type = i.kind === "power" ? "site" : i.kind === "water" ? "closure" : "segment";
    attention.push({ tone: i.kind === "cut" || i.kind === "power" ? "bad" : "warn", kind: "incident", title: i.title, detail: `Open since ${i.clock}${i.missionId ? ` · mission ${i.missionId} working on it` : " · no mission yet"}`, ask: `What is the impact of the ${String(i.label ?? "fault").toLowerCase()} on ${entity(type, i.target)} right now, and who is working on it?` });
  }
  const permit = risky.find((p) => !open.some((i) => i.target === p.segment));
  if (permit) attention.push({ tone: permit.risk >= 0.7 ? "bad" : "warn", kind: "permit", title: `Digging ${permit.distanceM ?? "near"} m from ${permit.segment}`, detail: `${permit.holder} · risk ${Math.round(permit.risk * 100)}% · until ${day(permit.endsAt)}`, ask: `What is the risk to ${entity("segment", permit.segment)} this week, and what should we do about it?` });
  const escalated = complaints.items.find((c) => c.escalations?.length) ?? complaints.items.find((c) => c.severity === "Critical");
  if (escalated) attention.push({ tone: "warn", kind: "complaint", title: `${escalated.id} ${escalated.escalations?.length ? "escalated" : "critical"} · ${SHORT[escalated.client] ?? escalated.client}`, detail: escalated.subject, ask: `Brief me on complaint ${escalated.id}: what happened, what we promised, and what we should do next.` });
  const owing = billing.topOverdue?.[0];
  if (owing && attention.length < 4) attention.push({ tone: "info", kind: "billing", title: `${SHORT[owing.id] ?? owing.name}: ${qarShort(owing.overdueQar)} overdue`, detail: `${plural(owing.invoices, "invoice")} · oldest ${owing.oldestDaysOverdue} days past due`, ask: `Show me ${SHORT[owing.id] ?? owing.name}'s overdue invoices and what we should do to collect them.` });
  const short = works.find((w) => w.shortNotice);
  if (short && attention.length < 4) attention.push({ tone: "warn", kind: "works", title: `${short.id} on short notice`, detail: `${short.title} · ${day(short.windowStartAt)}`, ask: `Planned works ${short.id} gives our clients less than 10 working days' notice. What are our options?` });
  // The headline counts what is shown: at most four items, the decisions first.
  const shown = attention.slice(0, 4);
  const others = shown.filter((a) => a.kind !== "incident").length;
  const summary = open.length ? `${plural(open.length, "incident")} open on the network${others ? ` and ${plural(others, "other thing")} to look at` : ""}.` : `All ${k.cables} cables are lit${shown.length ? `; ${plural(shown.length, "thing")} need${shown.length === 1 ? "s" : ""} your attention` : ""}.`;
  return { headline: `${greetingFor(identity)}. ${summary}`, visuals: [tiles, map].filter(Boolean), attention: shown };
}

function hospitality(identity, decisions) {
  const s = reservations.stats();
  const waiting = workflows
    .list()
    .filter((w) => WAITING.has(w.status))
    .slice(0, 20);
  const insights = fleet.insights();
  const tiles = kpiTiles("Tonight and today", [
    { label: "Occupancy tonight", value: s.tonight.occupancy, format: "pct", tone: s.tonight.occupancy >= 80 ? "ok" : "info", hint: `${s.tonight.sold} of ${s.rooms} rooms` },
    { label: "Rooms free tonight", value: s.tonight.available, tone: s.tonight.available < 10 ? "warn" : "info" },
    { label: "Arrivals today", value: s.arrivalsToday, tone: "info", hint: `${s.arrivedToday} checked in` },
    { label: "VIP arrivals", value: s.vipArrivals.length, tone: s.vipArrivals.length ? "ai" : "info", hint: "Gold and Platinum" },
    { label: "Waiting for a person", value: waiting.length, tone: waiting.length ? "warn" : "ok", hint: "missions to approve or help" },
    { label: "Plant predictions", value: insights.length, tone: insights.some((i) => i.severity === "high") ? "bad" : insights.length ? "warn" : "ok", hint: "IoT: failures the AI sees coming" },
  ]);
  const nights = s.forecast.slice(0, 14);
  const chart =
    nights.length > 2
      ? {
          type: "combo",
          title: "The next two weeks: occupancy and ADR",
          x: "Night",
          bars: ["Occupancy"],
          lines: ["Adr"],
          labels: { Adr: "ADR" },
          columns: [
            { name: "Night", type: "datetime" },
            { name: "Occupancy", type: "real" },
            { name: "Adr", type: "int" },
          ],
          rows: nights.map((n) => ({ Night: `${n.night}T00:00:00Z`, Occupancy: n.occupancy, Adr: n.adr })),
          formats: { Occupancy: "pct", Adr: "qar" },
        }
      : null;
  const attention = decisionItems(decisions);
  for (const w of waiting.slice(0, 2)) attention.push({ tone: w.status === "needs_attention" ? "bad" : "warn", kind: "mission", title: w.title, detail: w.statusText ?? (w.status === "awaiting_approval" ? "Waiting for an approval" : "Needs a person"), ask: `What is mission ${w.id} waiting for, and what do you recommend?` });
  const vip = s.vipArrivals.find((v) => v.status !== "CheckedIn");
  if (vip) attention.push({ tone: "ai", kind: "vip", title: `${vip.tier} arrival: ${vip.name}`, detail: `${vip.roomType}${vip.roomNumber ? ` · room ${vip.roomNumber}` : ""} · expected ${vip.eta}`, ask: `${vip.name} (${vip.tier}) arrives today. What do we know about them, and how do we make the arrival special?` });
  const top = insights[0];
  if (top && attention.length < 4) attention.push({ tone: top.severity === "high" ? "bad" : "warn", kind: "plant", title: top.title, detail: top.prediction, ask: `${top.title}. How serious is it, and who should fix it?` });
  const shown = attention.slice(0, 4);
  const summary = `${s.tonight.occupancy}% occupied tonight with ${plural(s.tonight.available, "room")} free${shown.length ? `; ${plural(shown.length, "thing")} need${shown.length === 1 ? "s" : ""} your attention` : ""}.`;
  return { headline: `${greetingFor(identity)}. ${summary}`, visuals: [tiles, chart].filter(Boolean), attention: shown };
}

/** Any other edition: the work in flight and what waits for a person (its own words come from its missions). */
function generic(identity, decisions) {
  const list = workflows.list();
  const today = new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10);
  const waiting = list.filter((w) => WAITING.has(w.status));
  const running = list.filter((w) => ["running", "waiting", "scheduled"].includes(w.status));
  const done = list.filter((w) => w.status === "completed" && String(w.updatedAt ?? "").slice(0, 10) === today);
  const tiles = kpiTiles("The AI workforce now", [
    { label: "Missions running", value: running.length, tone: "ai" },
    { label: "Waiting for a person", value: waiting.length, tone: waiting.length ? "warn" : "ok" },
    { label: "Completed today", value: done.length, tone: "ok" },
  ]);
  const attention = [...decisionItems(decisions), ...waiting.slice(0, 3).map((w) => ({ tone: w.status === "needs_attention" ? "bad" : "warn", kind: "mission", title: w.title, detail: w.statusText ?? "Needs a person", ask: `What is mission ${w.id} waiting for, and what do you recommend?` }))].slice(0, 4);
  return { headline: `${greetingFor(identity)}. ${attention.length ? `${plural(attention.length, "thing")} need${attention.length === 1 ? "s" : ""} your attention.` : "Nothing is waiting for you right now."}`, visuals: [tiles].filter(Boolean), attention };
}

/** The brief for this person in the edition running now (`decisions`: the Decision Room's, waiting for a person). */
export function briefing(identity, { decisions = [] } = {}) {
  const id = industry.active().id;
  const body = id === "telecom" ? telecom(identity, decisions) : id === "hospitality" ? hospitality(identity, decisions) : generic(identity, decisions);
  return { edition: id, at: new Date().toISOString(), clock: hotelClock.hhmm?.() ?? null, ...body };
}
