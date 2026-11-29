// The shift handover for Ask and the AI Orchestrator (query_network view "handover"): the latest handover written at
// 07:00 or 19:00 (or one by id), or the handover's content as it would be written now (status "now"). And the AI
// workforce on the NOC's shift (view "noc_workforce"): what each agent is doing now, with whom, and what it delivered.
import { percentText, SLA } from "../qnbn-data.js";
import { barsOf, kpiTiles, timelineOf } from "../visuals.js";
import { changeCalendar } from "./changes.js";
import { handoverFacts, nextSlot, rulesNarrative, shiftHandover } from "./handover.js";
import { workforceInShift, workforceOnShift } from "./handover-workforce.js";

const plural = (n, word, many = `${word}s`) => `${Number(n).toLocaleString("en-US")} ${n === 1 ? word : many}`;
function table(title, rows) {
  if (!rows.length) return null;
  const columns = Object.keys(rows[0]).map((name) => ({ name, type: rows.every((r) => typeof r[name] === "number") ? "int" : "string" }));
  return { type: "table", title, columns, rows };
}

export const views = {
  handover: {
    describe:
      "handover: the NOC's shift handover (written by AI at 07:00 and 19:00 Doha for the incoming duty NOC manager): the outgoing and incoming managers on the crew rota, the headline, open incidents with their next actions, tickets due for repair in the shift (SLA and R6), risks (degrading fibres, digging near the trunks, the central offices' plant), the shift's works and changes with conflicts, crews on duty and standby, approvals waiting and whether it was acknowledged; status \"now\" = the content as it would be written now, id = one HO-…",
    run: async (args, ctx) => {
      const now = Date.now();
      let h = args.id ? shiftHandover.get(String(args.id).trim().toUpperCase()) : null;
      if (args.id && !h) return { error: `There is no shift handover ${String(args.id).slice(0, 30)}: the last ones are ${shiftHandover.list().slice(0, 3).map((x) => x.id).join(", ") || "not written yet"}.` };
      let draft = false;
      if (!h && (String(args.status ?? "").toLowerCase() === "now" || !shiftHandover.latest())) {
        const slot = nextSlot(now);
        const facts = handoverFacts({ now, slot, works: changeCalendar.between(slot.incoming.start, slot.incoming.end, { now }) });
        const story = rulesNarrative(facts);
        h = { id: null, createdAt: new Date(now).toISOString(), trigger: "now (not kept)", ...facts, incidents: facts.incidents.map((i) => ({ ...i, next: story.next[i.id] ?? i.next })), headline: story.headline, summary: story.summary, priorities: story.priorities, notes: story.notes, ai: { source: "rules" }, ack: null, delivery: null };
        draft = true;
      }
      h ??= shiftHandover.latest();
      const ref = ctx.cite({ label: `QNBN NOC · Shift handover${h.id ? ` ${h.id}` : " (now)"}`, title: `${h.slot.label}: ${h.outgoing.manager.name} → ${h.incoming.manager.name}`, detail: [h.headline, h.ack ? `acknowledged by ${h.ack.by}` : draft ? "as it would be written now" : "not acknowledged yet", h.ai?.source === "ai" ? "written by AI" : "written from the records"].join(" · ") });
      return {
        output: {
          ref,
          id: h.id,
          handover: h.slot.label,
          written: h.createdAt,
          outgoing: { manager: h.outgoing.manager.name, shift: h.outgoing.label, window: h.outgoing.window, crew: h.outgoing.crew },
          incoming: { manager: h.incoming.manager.name, shift: h.incoming.label, window: h.incoming.window, crew: h.incoming.crew },
          headline: h.headline,
          summary: h.summary,
          priorities: h.priorities,
          incidents: h.incidents.map((i) => ({ ref: i.ref, title: i.title, impact: i.impact, next: i.next })),
          repairDeadlines: h.deadlines.map((d) => ({ ticket: d.id, priority: d.priority, client: d.client, due: d.due, status: d.status, sla: d.profile })),
          risks: h.risks.map((r) => `${r.title}: ${r.detail}`),
          works: h.works.items.map((w) => `${w.id} · ${w.type} · ${w.where} · ${w.window}${w.worst ? ` (${w.worst} conflict)` : ""}`),
          conflicts: h.works.conflicts.map((c) => ({ severity: c.severity, title: c.title, advice: c.advice })),
          freezes: h.works.freezes.map((f) => `${f.title} · ${f.window}`),
          onDuty: h.crews.roster.map((r) => `${r.duty}: ${r.name} (${r.status})`),
          approvalsWaiting: h.approvals.map((a) => a.what),
          notes: h.notes,
          acknowledged: h.ack ? { by: h.ack.by, at: h.ack.at } : null,
          delivered: h.delivery ? { email: h.delivery.email?.status ?? null, teams: h.delivery.teams?.status ?? null } : null,
        },
        rows: 1 + h.incidents.length + h.deadlines.length,
        visuals: [
          kpiTiles(`Shift handover · ${h.slot.label}`, [
            { label: "Open incidents", value: h.incidents.length, tone: h.incidents.some((i) => i.severity === "critical") ? "bad" : h.incidents.length ? "warn" : "ok" },
            { label: "Repair deadlines this shift", value: h.deadlines.length, tone: h.deadlines.some((d) => d.late) ? "bad" : h.deadlines.length ? "warn" : "ok", hint: `${h.deadlines.filter((d) => d.late).length} late` },
            { label: "Works and changes", value: h.works.items.length, tone: h.works.conflicts.some((c) => c.severity === "critical") ? "bad" : h.works.conflicts.length ? "warn" : "info", hint: plural(h.works.conflicts.length, "conflict") },
            { label: "Open tickets", value: h.kpis.openTickets, tone: h.kpis.byPriority.P1 ? "bad" : "info", hint: `P1 ${h.kpis.byPriority.P1 ?? 0} · P2 ${h.kpis.byPriority.P2 ?? 0}` },
            { label: "Approvals waiting", value: h.approvals.length, tone: h.approvals.length ? "warn" : "ok" },
            { label: "R6 this quarter", value: h.kpis.r6, format: "ratio", tone: h.kpis.r6 == null || h.kpis.r6 >= (h.kpis.r6Target ?? SLA.frtTarget) ? "ok" : "bad", hint: `target ${percentText(h.kpis.r6Target ?? SLA.frtTarget)} in ${SLA.frtWorkingHours} working hours` },
          ]),
          table("Repair deadlines in the incoming shift", h.deadlines.map((d) => ({ Ticket: d.id, Priority: d.priority, Client: d.client, Due: d.due, Status: d.status }))),
          timelineOf("The incoming shift's works and changes", h.works.items.length ? (changeCalendar.between(Date.parse(h.incoming.start), Date.parse(h.incoming.end)).items.map((i) => ({ id: i.id, label: `${i.id} · ${i.type} · ${i.where}`, detail: i.worst ? `${i.worst} conflict` : i.status, start: i.start, end: i.end, tone: i.worst === "critical" || i.worst === "high" ? "bad" : i.worst ? "warn" : "ai", kind: "works" }))) : []),
        ].filter(Boolean),
        args: h.id ?? "now",
      };
    },
  },
  noc_workforce: {
    describe:
      "noc_workforce: what the AI workforce is doing in the NOC on this shift: the duty NOC manager on the rota, each agent the NOC works with (Yousef incidents, Karim field dispatch, Layla and Rania clients, Amira SLA and the CRA, Sam cyber, Aya network twin, Basel permits, Ziad partners, Hana on-call) with what it is doing now, its missions running and done today, the people, partners and clients in the loop, approvals waiting for a person and its latest outcomes; the hand-offs between agents, people and partners; the day's hours returned and credits avoided; status \"shift\" = what the AI workforce did this shift; search = an agent's name",
    run: async (args, ctx) => {
      const q = String(args.search ?? args.id ?? "").trim().toLowerCase();
      if (String(args.status ?? "").toLowerCase() === "shift") {
        const s = await workforceInShift();
        const ref = ctx.cite({ label: "QNBN NOC · AI workforce this shift", title: s.sentence, detail: `${s.counts.completed} completed · ${s.hoursReturned} hours returned` });
        return {
          output: { ref, from: s.from, to: s.to, summary: s.sentence, missions: s.missions.map((m) => ({ id: m.id, title: m.title, lead: m.lead, status: m.status, outcome: m.outcome })), outcomes: s.outcomes.map((o) => `${o.lead ?? "Agent"}: ${o.text}`), inTheLoop: s.cast, waitingForAPerson: s.waiting.map((w) => w.title), value: s.value },
          rows: s.missions.length,
          visuals: [
            kpiTiles("The AI workforce this shift", [
              { label: "Missions", value: s.counts.missions, tone: "ai", hint: `${s.counts.completed} completed` },
              { label: "Hours returned", value: s.hoursReturned, tone: "ok" },
              { label: "Credits avoided", value: Math.round(s.value.creditsAvoidedQar ?? 0), format: "qar", tone: "ok" },
              { label: "Waiting for a person", value: s.waiting.length, tone: s.waiting.length ? "warn" : "ok" },
            ]),
            table("Missions this shift", s.missions.map((m) => ({ Mission: m.title, Lead: m.lead ?? "", Status: m.status, Outcome: m.outcome ?? m.statusText ?? "" }))),
          ].filter(Boolean),
          args: "this shift",
        };
      }
      const w = await workforceOnShift();
      const crew = q ? w.crew.filter((a) => `${a.name} ${a.focus} ${a.title}`.toLowerCase().includes(q)) : w.crew;
      const ref = ctx.cite({ label: "QNBN NOC · AI workforce on shift", title: `${w.shift.label} · ${w.shift.manager.name} (duty NOC manager, crew ${w.shift.crew})`, detail: `${plural(w.totals.running, "mission")} running · ${w.totals.completed} done today · ${plural(w.totals.waitingOnPeople, "approval")} waiting for a person` });
      return {
        output: {
          ref,
          shift: { label: w.shift.label, dutyNocManager: w.shift.manager.name, crew: w.shift.crew, nextHandover: w.shift.nextHandover, onDutyAndCall: w.shift.roster.map((r) => `${r.duty}: ${r.name} (${r.status})`) },
          totals: w.totals,
          value: w.value,
          agents: crew.map((a) => ({ agent: `${a.name} (${a.focus})`, now: a.now.text, running: a.running, doneToday: a.completed, people: a.people.map((p) => p.name), partners: a.partners.map((p) => p.name), clients: a.customers.map((p) => p.name), waiting: a.waiting.map((x) => x.title), latestOutcomes: a.outcomes.map((o) => o.text) })),
          handoffs: w.handoffs.slice(0, 10).map((x) => `${x.from.name} → ${x.to.name}: ${x.text}`),
          waitingForAPerson: w.waiting.map((x) => `${x.title} (${x.agent})`),
        },
        rows: crew.length,
        visuals: [
          kpiTiles(`AI workforce on shift · ${w.shift.manager.name}`, [
            { label: "Missions running", value: w.totals.running, tone: "ai", hint: `${w.totals.agentsWorking} agents working` },
            { label: "Done today", value: w.totals.completed, tone: "ok" },
            { label: "Waiting for a person", value: w.totals.waitingOnPeople, tone: w.totals.waitingOnPeople ? "warn" : "ok" },
            { label: "Partners engaged", value: w.totals.partners, tone: "info", hint: `${w.totals.customers} clients told` },
            { label: "Hours returned", value: w.value.hoursReturned, tone: "ok" },
          ]),
          table("The AI workforce on shift", crew.map((a) => ({ Agent: a.name, "Looks after": a.focus, Now: a.now.text, Running: a.running, "Done today": a.completed, Waiting: a.waiting.length }))),
          barsOf("Missions today by agent", crew.map((a) => [a.name, a.running + a.completed]), { label: "Agent", value: "Missions" }),
        ].filter(Boolean),
        args: q || w.shift.label,
      };
    },
  },
};
