// The AI's view of rollout and demand (query_network's `rollout`), so Ask and the AI Orchestrator answer the planning
// manager from homes, buildings and towers passed and connected by municipality, the targets, the demand and the cases.
import { barsOf, kpiTiles } from "../visuals.js";
import { demandMap, liveRollout } from "./rollout.js";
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
const STATUS = { met: "Target met", "on-track": "On track", behind: "Behind" };

async function rolloutView(args, ctx) {
  const v = liveRollout();
  const q = lower(args.search ?? args.id);
  const one = q ? v.municipalities.find((m) => lower(m.name) === q || lower(m.id) === q || lower(m.name).includes(q)) : null;
  if (q && !one && !["all", "demand", "towers", "developments"].includes(q)) return { error: `No municipality matches “${String(args.search ?? args.id).slice(0, 40)}”: Doha, Al Rayyan, Al Wakrah, Al Khor, Al Daayen, Umm Salal, Al Shamal or Al Shahaniya.` };
  const n = v.national;
  if (one) {
    const devs = v.demand.developments.filter((d) => d.municipality === one.id);
    const towers = v.demand.towers.filter((t) => t.municipality === one.id);
    const ref = ctx.cite({ label: `QNBN network planning · Rollout · ${one.name}`, title: `${one.name}: ${pct(one.coverage)}% of homes passed against ${pct(one.target)}% (${STATUS[one.status]})`, detail: `${one.passed.toLocaleString("en-US")} of ${one.households.toLocaleString("en-US")} homes passed · ${pct(one.takeup)}% take-up · ${one.towers.fibre} of ${one.towers.total} towers on fibre · case ${qar(one.case.capexQar)}, ${one.case.paybackYears ?? "–"} years` });
    return {
      output: {
        ref,
        municipality: { name: one.name, kind: one.kind, housing: one.housing, households: one.households, households2027: one.households2027, homesPassed: one.passed, homesConnected: one.connected, buildingsPassed: one.buildings.passed, buildingsConnected: one.buildings.connected, coveragePct: pct(one.coverage), coverage2027IfNotBuiltPct: pct(one.coverage2027), targetPct: pct(one.target), status: STATUS[one.status], homesToTarget: one.gapHomes, homesToPassBy2027: one.toPass2027, takeupPct: pct(one.takeup), towers: one.towers },
        developments: devs.map((d) => ({ name: d.name, homes: d.homes, buildings: d.buildings, status: d.status, readyFor: d.rfs, feederKm: d.feeder.km, nearestSite: d.feeder.siteName, feederCapexQar: d.feeder.capexQar })),
        towersWithoutFibre: towers.slice(0, 12).map((t) => ({ id: t.id, operator: t.operator, tech: t.tech, state: t.state === "awaiting" ? "fibre order in flight" : "on microwave", kmFromCable: t.cableKm })),
        businessCase: { ...one.case, lines: one.case.lines.map((l) => `${l.label}: ${qar(l.qar)}`) },
        targets: v.targets,
        aiWorkforce: await agentWork("rollout", one.id),
      },
      rows: 1,
      visuals: [
        kpiTiles(`${one.name}: rollout`, [
          { label: "Homes passed", value: pct(one.coverage), format: "pct", tone: one.status === "met" ? "ok" : one.status === "on-track" ? "warn" : "bad", hint: `target ${pct(one.target)}%` },
          { label: "Take-up", value: pct(one.takeup), format: "pct", tone: "info", hint: `${one.connected.toLocaleString("en-US")} homes connected` },
          { label: "Towers on fibre", value: one.towers.fibre, of: one.towers.total, tone: one.towers.microwave ? "warn" : "ok" },
          { label: "Business case", value: one.case.capexQar, format: "qar", tone: "ai", hint: `${one.case.paybackYears ?? "–"} years · ${one.case.verdict}` },
        ]),
        demandMap(v, { title: `${one.name}: demand`, focus: one.id }),
      ].filter(Boolean),
      args: one.name,
    };
  }
  const ref = ctx.cite({ label: "QNBN network planning · Rollout and demand", title: `${pct(n.coverage)}% of Qatar's homes passed against a ${pct(n.target)}% target; ${n.behind} municipalities behind`, detail: `${n.passed.toLocaleString("en-US")} of ${n.households.toLocaleString("en-US")} homes · ${pct(n.takeup)}% take-up · ${n.towers.fibre} of ${n.towers.total} towers on fibre · ${v.demand.totals.developments} developments with ${v.demand.totals.homes.toLocaleString("en-US")} homes coming` });
  return {
    output: {
      ref,
      national: { households: n.households, households2027: n.households2027, homesPassed: n.passed, homesConnected: n.connected, coveragePct: pct(n.coverage), coverage2027IfNotBuiltPct: pct(n.coverage2027), targetPct: pct(n.target), homesToTarget: n.gapHomes, homesToPassBy2027: n.toPass2027, takeupPct: pct(n.takeup), buildings: n.buildings, towers: n.towers, municipalitiesBehind: n.behind },
      municipalities: v.municipalities.map((m) => ({ name: m.name, coveragePct: pct(m.coverage), targetPct: pct(m.target), status: STATUS[m.status], homesPassed: m.passed, households: m.households, takeupPct: pct(m.takeup), towersOnFibre: `${m.towers.fibre} of ${m.towers.total}`, caseCapexQar: m.case.capexQar, paybackYears: m.case.paybackYears, verdict: m.case.verdict })),
      demand: { developments: v.demand.developments.map((d) => ({ name: d.name, municipality: d.municipalityName, homes: d.homes, buildings: d.buildings, status: d.status, readyFor: d.rfs })), opportunities: v.demand.opportunities.slice(0, 10).map((o) => ({ id: o.id, client: o.clientName, title: o.title, stage: o.stage, valueQar: o.valueQar })), totals: v.demand.totals },
      targets: v.targets,
      assumptions: v.assumptions,
    },
    rows: v.municipalities.length,
    visuals: [
      kpiTiles("Rollout against the targets", [
        { label: "Homes passed", value: pct(n.coverage), format: "pct", tone: n.coverage >= n.target ? "ok" : "warn", hint: `target ${pct(n.target)}% · ${n.passed.toLocaleString("en-US")} homes` },
        { label: "Take-up", value: pct(n.takeup), format: "pct", tone: "info" },
        { label: "Towers on fibre", value: n.towers.fibre, of: n.towers.total, tone: n.towers.microwave ? "warn" : "ok", hint: `${n.towers.microwave} on microwave · ${n.towers.awaiting} awaiting fibre` },
        { label: "Municipalities behind", value: n.behind, of: v.municipalities.length, tone: n.behind ? "warn" : "ok" },
        { label: "Homes coming (developments)", value: v.demand.totals.homes, tone: "ai", hint: `${v.demand.totals.developments} developments` },
      ]),
      barsOf("Homes passed by municipality (%)", v.municipalities.map((m) => [m.name, pct(m.coverage)]), { label: "Municipality", value: "CoveragePct", format: "num1", sort: false }),
      demandMap(v),
      table("Rollout by municipality", v.municipalities.map((m) => ({ Municipality: m.name, CoveragePct: pct(m.coverage), TargetPct: pct(m.target), Status: STATUS[m.status], TowersOnFibre: m.towers.fibre, CaseQar: m.case.capexQar, PaybackYears: m.case.paybackYears ?? 0 })), { formats: { CaseQar: "qar" } }),
    ].filter(Boolean),
    args: "all municipalities",
  };
}

export const views = {
  rollout: {
    describe: "rollout: fibre rollout and demand for network planning: homes and buildings passed and connected and towers on fibre by municipality (Doha, Al Rayyan, Al Wakrah, Al Khor, Al Daayen, Umm Salal, Al Shamal, Al Shahaniya) against the rollout targets set in line with the National Broadband Plan, the new developments coming (Lusail districts, Simaisma, Ras Bufontas and Umm Alhoul free zones, Mina District...), towers on microwave, sales opportunities and the business case per area (capex, take-up, wholesale revenue, payback); search = one municipality, with what the AI workforce is doing to turn its demand into orders",
    run: rolloutView,
  },
};
