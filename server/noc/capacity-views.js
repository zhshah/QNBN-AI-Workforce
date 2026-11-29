// The AI's view of fibre capacity (query_network's `capacity`), so Ask and the AI Orchestrator answer the planning
// manager from every cable's fibres, its order pipeline, when it runs out and the upgrade that relieves it.
import { NETWORK } from "../network-twin.js";
import { barsOf, kpiTiles, mapOf } from "../visuals.js";
import { frame } from "../visuals-network.js";
import { byPressure, cableDetail, capacityOverview, liveCapacity, planning } from "./capacity.js";
import { agentWork } from "./planning-playbooks.js";

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
function columnsOf(rows) {
  return Object.keys(rows[0] ?? {}).map((name) => {
    const values = rows.map((r) => r[name]).filter((v) => v != null && v !== "");
    const type = !values.length ? "string" : values.every((v) => typeof v === "number") ? (values.every(Number.isInteger) ? "int" : "real") : values.every((v) => typeof v === "boolean") ? "bool" : values.every((v) => typeof v === "string" && ISO.test(v)) ? "datetime" : "string";
    return { name, type };
  });
}
const table = (title, rows, more = {}) => (rows.length ? { type: "table", title, columns: columnsOf(rows), rows, ...more } : null);
const lower = (v) => String(v ?? "").toLowerCase().trim();
const pct = (v) => Math.round(v * 1000) / 10;
const qar = (n) => `QAR ${Math.round(n ?? 0).toLocaleString("en-US")}`;
const day = (iso) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Qatar" }) : null);
/** A share committed as a tone: red from the urgent share, amber from the hot one, then a watch band 20 points below (Admin › Processes). */
const tone = (u, r = planning()) => (u >= r.red ? "bad" : u >= r.amber ? "risk" : u >= Math.max(0, r.view.amberPct - 20) / 100 ? "warn" : "ok");
/** The map's key to those tones. */
const legendOf = ({ amberPct, redPct }) => {
  const watch = Math.max(0, amberPct - 20);
  return [{ tone: "bad", label: `${redPct}% or more` }, { tone: "risk", label: `${amberPct}-${redPct}%` }, { tone: "warn", label: `${watch}-${amberPct}%` }, { tone: "ok", label: `Under ${watch}%` }];
};
const SEGMENTS = new Map(NETWORK.segments.map((s) => [s.id, s]));

/** A cable by its ID or a part of its name ("LUS-WB-02", "Lusail Expressway"). */
function cableOf(value) {
  const q = lower(value);
  if (!q) return null;
  return SEGMENTS.get(q.toUpperCase()) ?? NETWORK.segments.find((s) => lower(s.name).includes(q)) ?? null;
}
const upgradeFacts = (u) => ({ option: u.title, feasible: u.feasible, detail: u.detail, capexQar: u.capex.totalQar, leadTime: u.leadTime.label, fibresAdded: u.fibresAdded, utilisationAfterPct: pct(u.after.utilisation), runwayAfter: u.after.label, startBy: u.economics.startNow ? "now" : day(u.economics.startBy), paybackMonthsOfSales: u.economics.paybackMonths, firstYearOfSalesQar: u.economics.firstYearQar, enabledWithin3YearsQar: u.economics.enabled3yQar, pipelineOnRouteQar: u.economics.pipelineQar, recommended: u.recommended });

async function capacityView(args, ctx) {
  const s = cableOf(args.cable ?? args.id ?? args.search);
  if ((args.cable || args.id) && !s) return { error: `No cable matches “${String(args.cable ?? args.id).slice(0, 40)}”: use a segment ID such as LUS-WB-02.` };
  if (s) {
    const c = cableDetail(liveCapacity(), s.id);
    const f = c.fibres;
    const r = planning();
    const ref = ctx.cite({ label: `QNBN network planning · Capacity · ${c.id}`, title: `${c.id} · ${pct(f.utilisation)}% committed, ${f.spare} spare of ${f.total} fibres`, detail: `${f.lit} lit · ${f.reservedOrders} reserved by orders · ${f.reservedPlans} by 5G plans · ${f.held} held · ${c.exhaustion.label}` });
    const rec = c.upgrades.find((u) => u.recommended);
    return {
      output: {
        ref,
        cable: { id: c.id, name: c.name, from: c.fromName, to: c.toName, tier: c.tier, ring: c.ring, lengthKm: c.lengthKm, status: c.status },
        fibres: { total: f.total, lit: f.lit, reservedByOrders: f.reservedOrders, reservedBy5gPlans: f.reservedPlans, heldForRepairs: f.held, spare: f.spare, shortBy: f.short, utilisationPct: pct(f.utilisation) },
        growth: { fibresPerMonth: c.growth.monthlyNetAdds, quarterPct: c.growth.quarterPct, basis: c.growth.basis },
        runsOut: c.exhaustion.label,
        runsOutOn: day(c.exhaustion.at),
        orders: c.orders.slice(0, 8).map((o) => ({ id: o.id, client: o.clientName, title: o.title, fibres: o.fibres, stage: o.stage, firstYearQar: o.quoteQar })),
        fiveGReservations: c.plans.map((p) => ({ id: p.id, operator: p.operator, sites: p.sites, fibres: p.fibres, heldUntil: day(p.heldUntil) })),
        ducts: { config: c.ducts.config, subducts: c.ducts.subducts, occupied: c.ducts.occupied, free: c.ducts.free, note: c.ducts.note },
        closures: { total: c.closures.length, fullAfterPipeline: c.closuresFull, fullest: c.closures.sort((a, b) => b.fillAfter - a.fillAfter).slice(0, 3).map((x) => ({ id: x.id, manhole: x.manhole, splicesUsed: x.used, splices: x.splices, afterPipelinePct: pct(x.fillAfter) })) },
        upgrades: c.upgrades.map(upgradeFacts),
        reasons: c.reasons,
        aiWorkforce: await agentWork("capacity", c.id),
      },
      rows: 1,
      visuals: [
        kpiTiles(`${c.id} · ${c.name}`, [
          { label: "Committed", value: pct(f.utilisation), format: "pct", tone: f.utilisation >= r.red ? "bad" : f.utilisation >= r.amber ? "warn" : "ok", hint: `${f.lit} lit · ${f.reserved} reserved` },
          { label: "Spare fibres", value: f.spare, of: f.total, tone: f.spare ? "info" : "bad", hint: `${f.held} held for repairs` },
          { label: "Runs out", value: c.exhaustion.label, tone: c.exhaustion.months !== null && c.exhaustion.months <= r.hotMonths ? "bad" : "info" },
          { label: "Free sub-ducts", value: c.ducts.free, of: c.ducts.subducts, tone: c.ducts.free ? "ok" : "warn" },
          rec ? { label: "Recommended upgrade", value: rec.capex.totalQar, format: "qar", tone: "ai", hint: rec.economics.startNow ? "start now" : `start by ${day(rec.economics.startBy)}` } : null,
        ]),
        mapOf(`${c.id} on the network`, { bbox: frame(c.points, { minKm: 6, pad: 0.3 }), lines: [{ id: c.id, points: c.points, tone: tone(f.utilisation), label: `${c.id} · ${pct(f.utilisation)}%` }], points: [], legend: [{ tone: tone(f.utilisation), label: `${pct(f.utilisation)}% committed` }], open: `segment:${c.id}` }),
        table(`${c.id}: upgrade options`, c.upgrades.map((u) => ({ Option: u.title, Feasible: u.feasible, CapexQar: u.capex.totalQar, LeadTime: u.leadTime.label.split(":")[0], PaybackMonths: u.economics.paybackMonths, Recommended: u.recommended })), { formats: { CapexQar: "qar" } }),
      ].filter(Boolean),
      args: c.id,
    };
  }
  const v = capacityOverview();
  const t = v.totals;
  const ref = ctx.cite({ label: "QNBN network planning · Capacity", title: `${pct(t.utilisation)}% of QNBN's fibre committed; ${t.above80} cables above ${v.rules.amberPct}%`, detail: `${t.hot} on the hot list · first to run out: ${t.firstExhaustion ? `${t.firstExhaustion.id} (${t.firstExhaustion.label})` : "none"} · ${t.upgrades.count} upgrades for ${qar(t.upgrades.capexQar)}` });
  const hot = [...v.hot].sort(byPressure);
  const top = [...v.cables].sort((a, b) => b.fibres.utilisation - a.fibres.utilisation);
  return {
    output: {
      ref,
      totals: { cables: t.cables, fibreKm: t.fibreKm, committedPct: pct(t.utilisation), litPct: pct(t.litShare), spareFibreKm: t.spareFibreKm, above80: t.above80, above90: t.above90, overCommitted: t.short, exhaustingWithin12Months: t.exhaustingIn12, firstToRunOut: t.firstExhaustion, reservedByOrders: t.reservedOrders, reservedBy5gPlans: t.reservedPlans, upgrades: t.upgrades },
      hotList: hot.map((c) => ({ id: c.id, name: c.name, committedPct: pct(c.fibres.utilisation), spare: c.fibres.spare, shortBy: c.fibres.short, runsOut: c.exhaustion.label, reasons: c.reasons, upgrade: c.upgrade ? { option: c.upgrade.title, capexQar: c.upgrade.capexQar, startBy: c.upgrade.startNow ? "now" : day(c.upgrade.startBy), paybackMonthsOfSales: c.upgrade.paybackMonths } : null })),
      assumptions: v.assumptions,
    },
    rows: v.cables.length,
    visuals: [
      kpiTiles("Fibre capacity", [
        { label: "Fibre committed", value: pct(t.utilisation), format: "pct", tone: t.utilisation >= 0.75 ? "warn" : "ok", hint: `${t.fibreKm.toLocaleString("en-US")} fibre-km` },
        { label: `Cables above ${v.rules.amberPct}%`, value: t.above80, of: t.cables, tone: t.above80 ? "warn" : "ok" },
        { label: "First to run out", value: t.firstExhaustion ? t.firstExhaustion.id : "None", tone: t.firstExhaustion?.months !== undefined && t.firstExhaustion.months <= v.rules.hotMonths ? "bad" : "info", hint: t.firstExhaustion?.label ?? null },
        { label: "Upgrades proposed", value: t.upgrades.capexQar, format: "qar", tone: "ai", hint: `${t.upgrades.count} cables · ${t.upgrades.startNow} to start now` },
      ]),
      barsOf("Fibre committed by cable (%)", top.slice(0, 12).map((c) => [c.id, pct(c.fibres.utilisation)]), { label: "Cable", value: "CommittedPct", format: "num1" }),
      mapOf("Cables by fibre committed", { bbox: frame(hot.flatMap((c) => c.points), { minKm: 20, pad: 0.4 }), lines: [...v.cables].sort((a, b) => b.fibres.utilisation - a.fibres.utilisation).slice(0, 24).map((c) => ({ id: c.id, points: c.points, tone: tone(c.fibres.utilisation), label: c.hot ? `${c.id} · ${pct(c.fibres.utilisation)}%` : undefined })), points: [], legend: legendOf(v.rules), open: "network" }),
      table("Hot list", hot.map((c) => ({ Cable: c.id, CommittedPct: pct(c.fibres.utilisation), Spare: c.fibres.spare, RunsOut: c.exhaustion.label, Upgrade: c.upgrade?.title ?? "", CapexQar: c.upgrade?.capexQar ?? 0 })), { formats: { CapexQar: "qar" } }),
    ].filter(Boolean),
    args: "all cables",
  };
}

export const views = {
  capacity: {
    describe: "capacity: fibre capacity per cable for network planning (lit fibres, reserved by orders in flight and by the operators' 5G plans, held for repairs, spare, % committed), months to exhaustion at the current order rate, the hot list, and the upgrade that relieves each cable (a 288-fibre cable blown into a spare sub-duct or a new duct: capex, start-by date, payback); one cable with cable = its segment ID, with what the AI workforce is doing to prepare its upgrade",
    run: capacityView,
  },
};
