// Network planning · Planning & growth (the Network today tab for the planning manager): one summary of fibre use and
// exhaustion (capacity.js), shared-route risk (resilience.js), rollout against the targets (rollout.js) and the order
// pipeline that needs new build; and the planning report, a printable QNBN document of the same. Read-only.
import { config } from "../config.js";
import { dashboards } from "../dashboards.js";
import { ORDER_STAGES } from "../qnbn-data.js";
import { byPressure, capacityOverview, liveCapacity, liveCapacityInput } from "./capacity.js";
import { resilienceOverview } from "./resilience.js";
import { liveRollout } from "./rollout.js";

// An order's new build is behind it once it reaches splicing (survey, permits and civil works are done).
const BUILT = ORDER_STAGES.indexOf("Splicing");
const buildAhead = (stage) => {
  const at = ORDER_STAGES.indexOf(stage);
  return at < 0 || at < BUILT;
};

const sum = (list, f = (x) => x) => list.reduce((s, x) => s + (Number(f(x)) || 0), 0);
const qar = (n) => `QAR ${Math.round(n ?? 0).toLocaleString("en-US")}`;
const qarShort = (n) => (Math.abs(n) >= 1e6 ? `QAR ${(n / 1e6).toFixed(n >= 1e7 ? 1 : 2)}M` : Math.abs(n) >= 1e4 ? `QAR ${Math.round(n / 1e3)}k` : qar(n));
const pct = (v, d = 1) => `${(v * 100).toFixed(d)}%`;
const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const day = (iso) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: config.hotel?.timeZone || "Asia/Qatar" }) : "–");
const when = (iso) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: config.hotel?.timeZone || "Asia/Qatar" }) : "–");

/**
 * The orders in flight that need new build before they can be supplied: survey, permits and civil works still ahead (the
 * building is not ready for service and the order has not reached splicing), or a cable on their route over-committed.
 */
export function pipelineNeedingBuild(input = liveCapacityInput(), model = liveCapacity()) {
  const short = new Set(model.cables.filter((c) => c.fibres.short > 0).map((c) => c.id));
  const full = new Set(model.cables.filter((c) => c.fibres.spare === 0).map((c) => c.id));
  const orders = input.demand
    .map((o) => {
      const reasons = [];
      if (!o.rfsBuilding && buildAhead(o.stage)) reasons.push("civil");
      const over = (o.path ?? []).filter((id) => short.has(id));
      if (over.length) reasons.push("capacity");
      return { id: o.id, client: o.client, clientName: o.clientName, title: o.title, product: o.product, stage: o.stage, committedAt: o.committedAt, quoteQar: o.quoteQar, reasons, cables: over, fullCables: (o.path ?? []).filter((id) => full.has(id)) };
    })
    .filter((o) => o.reasons.length)
    .sort((a, b) => b.quoteQar - a.quoteQar);
  const of = (reason) => orders.filter((o) => o.reasons.includes(reason));
  return { count: orders.length, needsBuildQar: sum(orders, (o) => o.quoteQar), civil: { count: of("civil").length, qar: sum(of("civil"), (o) => o.quoteQar) }, capacity: { count: of("capacity").length, qar: sum(of("capacity"), (o) => o.quoteQar) }, onFullCables: orders.filter((o) => o.fullCables.length).length, orders: orders.slice(0, 8), totalPipelineQar: sum(input.demand, (o) => o.quoteQar), totalOrders: input.demand.length };
}

/** Planning & growth at a glance. */
export function planningSummary() {
  const cap = capacityOverview();
  const res = resilienceOverview();
  const ro = liveRollout();
  const pipeline = pipelineNeedingBuild();
  const t = cap.totals;
  const r = res.totals;
  const n = ro.national;
  const ranked = res.circuits.filter((c) => c.rank).slice(0, 4);
  const first = t.firstExhaustion;
  const headline = [
    `${pct(t.utilisation, 0)} of QNBN's fibre committed`,
    `${t.above80} cable${t.above80 === 1 ? "" : "s"} above ${cap.rules.amberPct}%`,
    first ? `${first.id} ${first.months === 0 ? "full on its orders" : `full in about ${Math.max(1, Math.round(first.months))} month${Math.max(1, Math.round(first.months)) === 1 ? "" : "s"}`}` : null,
    `${r.withSharedRisk} protected circuits sharing a cable or a building with their backup`,
    `${r.criticalUnprotected} critical circuits on a single path`,
    `${pct(n.coverage, 1)} of homes passed against a ${pct(n.target, 1)} target`,
  ].filter(Boolean);
  return {
    at: new Date().toISOString(),
    headline: `${headline.join(" · ")}.`,
    capacity: {
      utilisation: t.utilisation,
      litShare: t.litShare,
      cables: t.cables,
      fibreKm: t.fibreKm,
      spareFibreKm: t.spareFibreKm,
      above80: t.above80,
      above90: t.above90,
      short: t.short,
      hot: t.hot,
      exhaustingIn12: t.exhaustingIn12,
      firstExhaustion: first,
      upgrades: t.upgrades,
      top: cap.hot.slice(0, 5).map((c) => ({ id: c.id, name: c.name, tier: c.tier, utilisation: c.fibres.utilisation, spare: c.fibres.spare, short: c.fibres.short, exhaustion: c.exhaustion, severity: c.severity, upgrade: c.upgrade ? { title: c.upgrade.title, capexQar: c.upgrade.capexQar, startNow: c.upgrade.startNow, startBy: c.upgrade.startBy, paybackMonths: c.upgrade.paybackMonths } : null })),
      tiers: ["trunk", "metro", "long-haul", "access"].map((tier) => {
        const list = cap.cables.filter((c) => c.tier === tier);
        const fibreKm = sum(list, (c) => c.fibres.total * c.lengthKm);
        return { tier, cables: list.length, utilisation: fibreKm ? sum(list, (c) => c.fibres.committed * c.lengthKm) / fibreKm : 0, hot: list.filter((c) => c.hot).length };
      }),
    },
    resilience: {
      circuits: r.circuits,
      protected: r.protected,
      withSharedRisk: r.withSharedRisk,
      sameCable: r.sameCable,
      sameDuct: r.sameDuct,
      sameSite: r.sameSite,
      unprotected: r.unprotected,
      criticalUnprotected: r.criticalUnprotected,
      exposureMonthlyQar: r.exposureMonthlyQar,
      fixCapexQar: r.fixCapexQar,
      fixGainMinYear: r.fixGainMinYear,
      top: ranked.map((c) => ({ id: c.id, client: c.client, criticality: c.criticality, monthlyQar: c.monthlyQar, badges: c.badges, score: c.score, fix: c.fix ? { label: c.fix.label, capexQar: c.fix.capexQar, gainMinYear: c.fix.gainMinYear } : null })),
    },
    rollout: {
      households: n.households,
      households2027: n.households2027,
      passed: n.passed,
      connected: n.connected,
      coverage: n.coverage,
      coverage2027: n.coverage2027,
      takeup: n.takeup,
      target: n.target,
      gapHomes: n.gapHomes,
      toPass2027: n.toPass2027,
      behind: n.behind,
      met: n.met,
      towers: n.towers,
      developments: ro.demand.totals,
      municipalities: ro.municipalities.map((m) => ({ id: m.id, name: m.name, kind: m.kind, coverage: m.coverage, coverage2027: m.coverage2027, target: m.target, status: m.status, passed: m.passed, households: m.households, paybackYears: m.case.paybackYears, verdict: m.case.verdict })),
      by: ro.targets.by,
    },
    pipeline,
  };
}

// ---------- the planning report: a printable QNBN document ----------
const tone = (v, warn, bad) => (v >= bad ? "bad" : v >= warn ? "warn" : "ok");
const bar = (share, cls = "") => `<span class="bar ${cls}"><i style="width:${Math.max(2, Math.min(100, share * 100)).toFixed(1)}%"></i></span>`;
const BADGE = { "same-cable": "Same cable", "same-duct": "Same duct", "same-co": "Same CO/POP", "same-landing": "Same landing", "no-protection": "No protection", "record-gap": "Record gap" };

/** The planning report: capacity with the upgrades, shared-route risk with the fixes, rollout by municipality. Printable to PDF. */
export function planningReport() {
  const s = planningSummary();
  const cap = capacityOverview();
  const res = resilienceOverview();
  const ro = liveRollout();
  const hot = [...cap.hot].sort(byPressure);
  const risks = res.circuits.filter((c) => c.rank).slice(0, 14);
  const rows = (list) => list.join("");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>QNBN network planning report · ${esc(day(s.at))}</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  :root { --ink:#0f172a; --ink2:#334155; --ink3:#64748b; --line:#e2e8f0; --accent:#1d4ed8; --ok:#059669; --warn:#b45309; --bad:#be123c; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 13px/1.5 "Segoe UI", system-ui, sans-serif; color: var(--ink); background: #f1f5f9; }
  .page { max-width: 1060px; margin: 24px auto; padding: 36px 44px; background: #fff; box-shadow: 0 10px 40px -20px rgb(15 23 42 / 0.35); border-radius: 10px; }
  header { display: flex; justify-content: space-between; align-items: center; gap: 18px; padding-bottom: 18px; border-bottom: 3px solid var(--accent); }
  header img { height: 46px; }
  h1 { margin: 0; font-size: 22px; letter-spacing: -0.01em; }
  h2 { margin: 28px 0 10px; font-size: 16px; color: var(--accent); }
  .muted { color: var(--ink3); }
  .lede { margin: 16px 0 0; padding: 12px 14px; background: #eff6ff; border-left: 3px solid var(--accent); color: var(--ink2); }
  .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-top: 16px; }
  .kpi { padding: 10px 12px; border: 1px solid var(--line); border-radius: 8px; }
  .kpi b { display: block; font-size: 20px; }
  .kpi small { color: var(--ink3); }
  table { width: 100%; border-collapse: collapse; margin-top: 6px; }
  th { text-align: left; font-size: 10.5px; letter-spacing: 0.06em; text-transform: uppercase; color: var(--ink3); border-bottom: 1px solid var(--line); padding: 6px 8px; }
  td { padding: 7px 8px; border-bottom: 1px solid #f1f5f9; vertical-align: top; }
  td.n { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .mono { font-family: Consolas, ui-monospace, monospace; font-size: 12px; }
  .bar { display: inline-block; width: 90px; height: 7px; border-radius: 4px; background: #e2e8f0; overflow: hidden; vertical-align: middle; margin-right: 6px; }
  .bar i { display: block; height: 100%; background: var(--accent); }
  .bar.ok i { background: var(--ok); } .bar.warn i { background: #f59e0b; } .bar.bad i { background: var(--bad); }
  .tag { display: inline-block; margin: 0 4px 2px 0; padding: 0 7px; border-radius: 10px; font-size: 11px; background: #f1f5f9; color: var(--ink2); white-space: nowrap; }
  .tag.bad { background: #ffe4e6; color: var(--bad); } .tag.warn { background: #fef3c7; color: var(--warn); } .tag.ok { background: #d1fae5; color: var(--ok); }
  footer { margin-top: 30px; padding-top: 12px; border-top: 1px solid var(--line); color: var(--ink3); font-size: 11px; }
  .print { position: fixed; right: 18px; top: 18px; padding: 8px 14px; border: 0; border-radius: 8px; background: var(--accent); color: #fff; font: 600 13px "Segoe UI", sans-serif; cursor: pointer; }
  @media print { body { background: #fff; } .page { margin: 0; padding: 0; box-shadow: none; max-width: none; } .print { display: none; } h2 { break-after: avoid; } tr { break-inside: avoid; } }
</style></head>
<body>
<button class="print" type="button" onclick="window.print()">Print or save as PDF</button>
<div class="page">
  <header>
    <div><h1>Network planning report</h1><div class="muted">Capacity · shared-route resilience · rollout and demand · ${esc(when(s.at))} (Doha)</div></div>
    <img src="/brand/qnbn-logo.png" alt="Qatar National Broadband Network">
  </header>
  <p class="lede">${esc(s.headline)}</p>
  <div class="kpis">
    <div class="kpi"><small>Fibre committed (fibre-km)</small><b>${pct(s.capacity.utilisation, 1)}</b><small>${s.capacity.cables} cables · ${s.capacity.fibreKm.toLocaleString("en-US")} fibre-km</small></div>
    <div class="kpi"><small>Cables above ${cap.rules.amberPct}%</small><b>${s.capacity.above80}</b><small>${s.capacity.hot} on the hot list</small></div>
    <div class="kpi"><small>First to run out</small><b>${esc(s.capacity.firstExhaustion?.id ?? "None")}</b><small>${esc(s.capacity.firstExhaustion?.label ?? "No cable growing")}</small></div>
    <div class="kpi"><small>Upgrades proposed</small><b>${qarShort(s.capacity.upgrades.capexQar)}</b><small>${s.capacity.upgrades.count} cables · ${s.capacity.upgrades.startNow} to start now</small></div>
    <div class="kpi"><small>Circuits sharing risk with their backup</small><b>${s.resilience.withSharedRisk}</b><small>${s.resilience.sameCable} same cable · ${s.resilience.sameDuct} same duct · ${s.resilience.sameSite} same CO/POP</small></div>
    <div class="kpi"><small>Critical circuits on one path</small><b>${s.resilience.criticalUnprotected}</b><small>${s.resilience.unprotected} circuits unprotected in all</small></div>
    <div class="kpi"><small>Homes passed</small><b>${pct(s.rollout.coverage, 1)}</b><small>target ${pct(s.rollout.target, 0)} · ${s.rollout.passed.toLocaleString("en-US")} of ${s.rollout.households.toLocaleString("en-US")}</small></div>
    <div class="kpi"><small>Pipeline needing new build</small><b>${qarShort(s.pipeline.needsBuildQar)}</b><small>${s.pipeline.count} orders in flight</small></div>
  </div>

  <h2>1. Capacity: the hot list and the upgrades</h2>
  <table><thead><tr><th>Cable</th><th>Fibres committed</th><th class="n">Spare</th><th>Runs out</th><th>Recommended upgrade</th><th class="n">Capex</th><th>Start</th></tr></thead><tbody>
  ${rows(hot.map((c) => `<tr><td><b class="mono">${esc(c.id)}</b><div class="muted">${esc(c.name)} · ${c.fibres.total} fibres · ${c.lengthKm} km</div></td><td>${bar(c.fibres.utilisation, tone(c.fibres.utilisation, cap.rules.amberPct / 100, cap.rules.redPct / 100))}${pct(c.fibres.utilisation, 0)}<div class="muted">${c.fibres.lit} lit · ${c.fibres.reservedOrders} orders · ${c.fibres.reservedPlans} 5G plans · ${c.fibres.held} held</div></td><td class="n">${c.fibres.short ? `<span class="tag bad">short ${c.fibres.short}</span>` : c.fibres.spare}</td><td>${esc(c.exhaustion.label)}</td><td>${esc(c.upgrade?.title ?? "–")}<div class="muted">${esc(c.upgrade?.leadTime ?? "")}</div></td><td class="n">${c.upgrade ? qar(c.upgrade.capexQar) : "–"}</td><td>${c.upgrade ? (c.upgrade.startNow ? '<span class="tag bad">Now</span>' : esc(day(c.upgrade.startBy))) : "–"}${c.upgrade?.paybackMonths ? `<div class="muted">pays back in ${c.upgrade.paybackMonths} month${c.upgrade.paybackMonths === 1 ? "" : "s"} of sales</div>` : ""}</td></tr>`))}
  </tbody></table>

  <h2>2. Resilience: circuits whose backup shares risk</h2>
  <table><thead><tr><th>#</th><th>Circuit</th><th>Shared risk</th><th class="n">Monthly</th><th class="n">Score</th><th>Proposed fix</th><th class="n">Capex</th></tr></thead><tbody>
  ${rows(risks.map((c) => `<tr><td class="n">${c.rank}</td><td><b class="mono">${esc(c.id)}</b><div class="muted">${esc(c.client)} · ${esc(c.type)} · ${esc(c.criticality)}</div></td><td>${c.badges.map((b) => `<span class="tag ${b === "no-protection" || b === "same-cable" ? "bad" : b === "record-gap" ? "" : "warn"}">${esc(BADGE[b] ?? b)}</span>`).join("")}<div class="muted">${esc(c.risks.filter((x) => x.severity > 0).map((x) => x.label).join("; "))}</div></td><td class="n">${qar(c.monthlyQar)}</td><td class="n">${c.score}</td><td>${esc(c.fix?.summary ?? "–")}</td><td class="n">${c.fix?.capexQar ? qar(c.fix.capexQar) : "–"}</td></tr>`))}
  </tbody></table>
  <p class="muted">Failure rates from ${esc(res.model.source)}: ${res.model.cutsPer100KmYear} cuts per 100 km a year, ${res.model.mttrHours} hours median repair. QNBN's standard: a diverse route shares no duct or chamber with the main path.</p>

  <h2>3. Rollout and demand by municipality</h2>
  <table><thead><tr><th>Municipality</th><th>Homes passed</th><th class="n">Households</th><th>Take-up</th><th>Towers on fibre</th><th class="n">Capex to pass the rest</th><th>Payback</th></tr></thead><tbody>
  ${rows(ro.municipalities.map((m) => `<tr><td><b>${esc(m.name)}</b><div class="muted">${esc(m.kind)} · target ${pct(m.target, 0)}</div></td><td>${bar(m.coverage, m.status === "met" ? "ok" : m.status === "on-track" ? "warn" : "bad")}${pct(m.coverage, 1)} <span class="tag ${m.status === "met" ? "ok" : m.status === "on-track" ? "warn" : "bad"}">${m.status === "met" ? "Target met" : m.status === "on-track" ? "On track" : "Behind"}</span><div class="muted">end-2027 if not built: ${pct(m.coverage2027, 1)} · ${m.toPass2027.toLocaleString("en-US")} homes to pass</div></td><td class="n">${m.households.toLocaleString("en-US")}</td><td>${pct(m.takeup, 0)}</td><td>${m.towers.fibre} of ${m.towers.total}${m.towers.microwave ? ` · ${m.towers.microwave} on microwave` : ""}</td><td class="n">${qar(m.case.capexQar)}</td><td>${m.case.paybackYears ?? "–"} years<div class="muted">${esc(m.case.verdict)}</div></td></tr>`))}
  </tbody></table>
  <p class="muted">${esc(ro.targets.source)} Targets by ${esc(ro.targets.by)}.</p>

  <footer>Qatar National Broadband Network · Network planning · generated from the live network twin and QNBN's records (demonstration data for real places) · ${esc(when(s.at))}</footer>
</div>
</body></html>`;
}

export const routes = [
  {
    method: "GET",
    path: "/api/noc/planning/summary",
    // The planning manager's dashboard (Network today › Planning & growth): its permission while it is restricted.
    permission: () => dashboards.permissionFor("planning"),
    label: "Planning & growth at a glance: fibre use and exhaustion, shared-route risk, coverage against target and the pipeline that needs new build",
    handler: () => planningSummary(),
  },
  {
    method: "GET",
    path: "/api/noc/planning/report",
    html: true,
    // It opens with the planning summary (Network today › Planning & growth): that dashboard's permission while restricted.
    permission: () => dashboards.permissionFor("planning"),
    label: "The network planning report: capacity upgrades, shared-route fixes and rollout by municipality, printable to PDF",
    handler: () => planningReport(),
  },
];
