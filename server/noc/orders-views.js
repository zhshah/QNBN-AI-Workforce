// The order journey's and the programmes' views for Ask and the AI Orchestrator (query_network): an order against R5 with
// its blockers, predicted date and free days owed, the open orders at risk, and the batch programmes site by site.
import { CLIENTS, lateSupplyRange, percentText, r5Rule, SLA } from "../qnbn-data.js";
import { barsOf, kpiTiles, timelineOf } from "../visuals.js";
import { GATES, orderJourney, stageLabel } from "./order-journey.js";
import { agentWork } from "./planning-playbooks.js";
import { programme, programmes } from "./programmes.js";

const clip = (text, max) => {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const lower = (text) => String(text ?? "").toLowerCase().trim();
const qar = (n) => `QAR ${Math.round(n ?? 0).toLocaleString("en-US")}`;
const day = (iso) => (iso ? new Date(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Qatar" }) : null);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
function columnsOf(rows) {
  return Object.keys(rows[0] ?? {}).map((name) => {
    const values = rows.map((r) => r[name]).filter((v) => v != null && v !== "");
    const type = !values.length ? "string" : values.every((v) => typeof v === "number") ? (values.every(Number.isInteger) ? "int" : "real") : values.every((v) => typeof v === "boolean") ? "bool" : values.every((v) => typeof v === "string" && ISO.test(v)) ? "datetime" : "string";
    return { name, type };
  });
}
const table = (title, rows, more = {}) => (rows.length ? { type: "table", title, columns: columnsOf(rows), rows, ...more } : null);
const findClient = (text) => {
  const q = lower(text);
  if (!q) return null;
  return CLIENTS.find((c) => lower(c.id) === q || lower(c.short) === q || lower(c.name) === q) ?? CLIENTS.find((c) => lower(`${c.name} ${c.short}`).includes(q)) ?? null;
};
const RISK_TEXT = { late: "late", at_risk: "at risk", on_track: "on track", delivered: "delivered", delivered_late: "delivered late" };
const cite = (ctx, ref) => ctx?.cite?.(ref) ?? null;

export const views = {
  order_journey: {
    describe:
      "order_journey: a service order's journey against R5 (`id` SO-…): its gates (feasibility, survey, wayleave and permits, civil works, cabling, splicing, OTDR acceptance, handover, billing), the supply clock in working days, what blocks it, the predicted ready-for-service date, the free days owed if it is late, who has the next move and what the AI workforce is doing to deliver it; without an id, the open orders that are late or at risk (`client` to narrow, `status` late, at_risk or all)",
    run: async (args, ctx) => {
      if (args.id) {
        let j;
        try {
          j = orderJourney.journey(args.id);
        } catch (error) {
          return { error: error.message };
        }
        const ref = cite(ctx, { label: `QNBN order journey · ${j.id}`, title: `${j.id} · ${clip(j.title, 90)}`, detail: [j.clientName, stageLabel(j.stage), j.clock.label, RISK_TEXT[j.risk], j.freeDaysOwed ? `${j.freeDaysOwed} free days owed` : null].filter(Boolean).join(" · ") });
        const output = {
          ref,
          id: j.id,
          title: ctx?.data ? ctx.data(j.title, 140) : clip(j.title, 140),
          client: j.clientName,
          product: `${j.product} × ${j.connections}`,
          route: `${j.aEndName} ↔ ${j.bEndName}`,
          stage: stageLabel(j.stage),
          readyForServiceBuilding: j.rfsBuilding,
          supplyClock: { regime: j.clock.label, workingDaysElapsed: j.clock.elapsedDays, target: j.clock.targetDays, workingDaysLeft: j.clock.leftDays },
          committed: day(j.committedAt),
          predicted: day(j.predictedAt),
          risk: RISK_TEXT[j.risk],
          riskText: j.riskText,
          lateWorkingDays: j.lateDays,
          freeDaysOwed: j.freeDaysOwed,
          freeDaysValueQar: j.freeDaysValueQar,
          blockers: j.blockers.map((b) => ({ what: b.title, detail: b.detail, party: b.party.name, chasedBy: b.chaser.name, costsWorkingDays: b.delayDays, lastChase: b.chased ? `${b.chased.status} ${day(b.chased.at)}${b.chased.reply ? `: ${clip(b.chased.reply, 160)}` : ""}` : null })),
          nextOwner: `${j.nextOwner.name} (${j.nextOwner.role})`,
          gates: j.gates.map((g) => ({ gate: g.label, status: g.status, planned: day(g.plannedAt), predicted: day(g.predictedAt), owner: g.owner.name })),
          thirdPartyWorks: j.risks.map((w) => `${w.id} ${w.holder} on ${w.segment}`),
          aiWorkforce: await agentWork("order", j.id),
          rule: `${r5Rule()}; late supply earns ${lateSupplyRange()} free days.`,
        };
        const timeline = timelineOf(`${j.id} · journey`, j.timeline.map((t) => ({ label: t.label, detail: t.detail, start: t.at, tone: t.tone, kind: t.kind })));
        return { output, rows: j.gates.length, visuals: [timeline, table(`${j.id} · gates`, j.gates.map((g) => ({ Gate: g.label, Status: g.status, Planned: day(g.plannedAt), Predicted: day(g.predictedAt), Owner: g.owner.name })))].filter(Boolean), args: j.id };
      }
      const board = orderJourney.board();
      const client = args.client ? findClient(args.client) : null;
      if (args.client && !client) return { error: `No QNBN client matches “${clip(args.client, 40)}”.` };
      const status = ["late", "at_risk", "on_track", "all"].includes(args.status) ? args.status : null;
      const rows = board.orders.filter((o) => (!client || o.client === client.id) && (status === "all" ? true : status ? o.risk === status : ["late", "at_risk"].includes(o.risk)));
      const k = board.kpis;
      const ref = cite(ctx, { label: "QNBN order journey", title: `${k.open} open orders: ${k.late} late, ${k.atRisk} at risk, ${k.onTrack} on track`, detail: `${k.freeDaysOwed} free days owed if nothing changes (about ${qar(k.freeDaysValueQar)}) · R5 projected ${k.r5.projected != null ? `${(k.r5.projected * 100).toFixed(1)}%` : "n/a"} on ${k.r5.orders} ready-for-service orders` });
      const items = rows.slice(0, 15).map((o) => ({ id: o.id, client: o.clientName, product: `${o.product} × ${o.connections}`, stage: stageLabel(o.stage), committed: day(o.committedAt), predicted: day(o.predictedAt), risk: RISK_TEXT[o.risk], riskText: o.riskText, freeDaysOwed: o.freeDaysOwed, blockers: o.blockers.map((b) => `${b.title} (${b.party})`), nextOwner: o.nextOwner.name }));
      return {
        output: { ref, open: k.open, late: k.late, atRisk: k.atRisk, onTrack: k.onTrack, freeDaysOwed: k.freeDaysOwed, freeDaysValueQar: k.freeDaysValueQar, r5Projected: k.r5.projected, r5ThisQuarter: k.qos?.value ?? null, shown: items.length, of: rows.length, orders: items },
        rows: rows.length,
        visuals: [
          kpiTiles("Orders against R5", [
            { label: "Open orders", value: k.open, tone: "info" },
            { label: "Late", value: k.late, tone: k.late ? "bad" : "ok" },
            { label: "At risk", value: k.atRisk, tone: k.atRisk ? "warn" : "ok" },
            { label: "Free days owed", value: k.freeDaysOwed, tone: k.freeDaysOwed ? "bad" : "ok", hint: qar(k.freeDaysValueQar) },
            { label: "R5 projected", value: k.r5.projected, format: "ratio", tone: k.r5.projected >= k.r5.target ? "ok" : "warn", hint: `target ${percentText(SLA.supplyTarget)} within ${SLA.supplyWorkingDays} working days` },
          ]),
          barsOf("Open orders by gate", GATES.filter((g) => k.byGate[g.key]).map((g) => [g.label, k.byGate[g.key]]), { label: "Gate", value: "Orders", sort: false }),
          table("Orders late or at risk", items.map((o) => ({ Order: o.id, Client: o.client, Stage: o.stage, Committed: o.committed, Predicted: o.predicted, Risk: o.risk, FreeDays: o.freeDaysOwed }))),
        ].filter(Boolean),
        args: [client?.short, status ?? "late and at risk"].filter(Boolean).join(" · "),
      };
    },
  },
  programmes: {
    describe:
      "programmes: QNBN's batch builds as programmes (Ooredoo's 5G densification of 12 tower links in Lusail and Al Daayen, Vodafone's 5G backhaul batch, the Ministry of Interior's national security sub-ring, Ashghal's radar cameras, the operators' 5G site orders): sites ready for service, on track, at risk and late, R5 on the on-net sites, each site's stage, ETA and blocker, and the AI workforce running the batch in waves; `id` (PG-…) or `search` for one programme",
    run: async (args, ctx) => {
      const list = programmes().programmes;
      const q = lower(args.search ?? args.client ?? "");
      const pick = args.id ? list.find((p) => p.id === String(args.id).trim().toUpperCase()) : q ? list.find((p) => lower(`${p.id} ${p.name} ${p.client}`).includes(q)) : null;
      if ((args.id || q) && !pick) return { error: `No programme matches “${clip(args.id ?? q, 40)}”. Programmes: ${list.map((p) => `${p.id} (${p.name})`).join("; ")}.` };
      if (pick) {
        const p = programme(pick.id);
        const k = p.kpis;
        const ref = cite(ctx, { label: `QNBN programmes · ${p.id}`, title: `${p.name}: ${k.ready} of ${k.sites} sites ready for service`, detail: `${k.onTrack} on track · ${k.atRisk} at risk · ${k.late} late · ${p.source}` });
        const sites = p.sites.map((s) => ({ site: s.name, network: s.net, stage: s.stage, status: s.status.replace("_", " "), eta: day(s.eta), blocker: s.blocker ? `${s.blocker.title} (${s.blocker.party})` : null }));
        return {
          output: { ref, id: p.id, name: p.name, client: p.client, kind: p.kind, source: p.source, description: p.description, kpis: k, nextMilestone: k.nextMilestone, sites: sites.slice(0, 40), aiWorkforce: await agentWork("programme", p.id) },
          rows: p.sites.length,
          visuals: [p.map, kpiTiles(p.name, [{ label: "Sites", value: k.sites, tone: "info" }, { label: "Ready for service", value: k.ready, of: k.sites, tone: "ok" }, { label: "On track", value: k.onTrack, tone: "info" }, { label: "At risk", value: k.atRisk, tone: k.atRisk ? "warn" : "ok" }, { label: "Late", value: k.late, tone: k.late ? "bad" : "ok" }, { label: "R5 on-net", value: k.r5.projected, format: "ratio", tone: (k.r5.projected ?? 1) >= (k.r5.target ?? SLA.supplyTarget) ? "ok" : "warn", hint: `${k.onNet} on-net · ${k.nearNet} near-net` }]), table(`${p.name} · sites`, sites.slice(0, 40).map((s) => ({ Site: s.site, Network: s.network, Stage: s.stage, Status: s.status, ETA: s.eta })))].filter(Boolean),
          args: p.id,
        };
      }
      const ref = cite(ctx, { label: "QNBN programmes", title: `${list.length} programmes, ${list.reduce((s, p) => s + p.kpis.sites, 0)} sites`, detail: list.map((p) => `${p.name}: ${p.kpis.ready}/${p.kpis.sites} ready`).join(" · ") });
      return {
        output: { ref, programmes: list.map((p) => ({ id: p.id, name: p.name, client: p.client, kind: p.kind, source: p.source, sites: p.kpis.sites, ready: p.kpis.ready, onTrack: p.kpis.onTrack, atRisk: p.kpis.atRisk, late: p.kpis.late, r5Projected: p.kpis.r5.projected, nextMilestone: p.kpis.nextMilestone })) },
        rows: list.length,
        visuals: [table("Programmes", list.map((p) => ({ Programme: p.name, Sites: p.kpis.sites, Ready: p.kpis.ready, OnTrack: p.kpis.onTrack, AtRisk: p.kpis.atRisk, Late: p.kpis.late })))].filter(Boolean),
        args: "all",
      };
    },
  },
};
