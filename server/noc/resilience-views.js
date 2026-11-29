// The AI's view of the shared-route (SRLG) audit (query_network's `resilience`), so Ask and the AI Orchestrator answer
// the planning manager and the CTO from each circuit's shared risk, what a cut of it would take down and the priced fix.
import { CLIENTS } from "../qnbn-data.js";
import { impactGraph, kpiTiles } from "../visuals.js";
import { BADGE_LABEL, circuitDetail, liveAudit, resilienceOverview } from "./resilience.js";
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
const qar = (n) => `QAR ${Math.round(n ?? 0).toLocaleString("en-US")}`;
const plural = (n, word, many = `${word}s`) => `${Number(n).toLocaleString("en-US")} ${n === 1 ? word : many}`;
const badges = (list) => list.map((b) => BADGE_LABEL[b] ?? b).join(", ");

/** A client's name as the circuits carry it, from a name, short name or ID. */
function clientMatch(value) {
  const q = lower(value);
  if (!q) return null;
  const c = CLIENTS.find((x) => lower(x.id) === q || lower(x.short) === q || lower(x.name) === q) ?? CLIENTS.find((x) => lower(`${x.name} ${x.short}`).includes(q));
  return c ? [lower(c.name), lower(c.short)] : [q];
}

async function resilienceView(args, ctx) {
  const id = String(args.id ?? "").trim().toUpperCase();
  if (id) {
    const d = circuitDetail(id);
    if (!d) return { error: `No circuit ${id.slice(0, 30)} on the network: use a circuit ID such as HMC-HGH-01.` };
    const fix = d.fix?.recommended;
    const ref = ctx.cite({ label: `QNBN network planning · Resilience · ${d.id}`, title: `${d.id} · ${d.client}: ${d.severity ? badges(d.badges) : "paths fully diverse"}`, detail: [`score ${d.score}`, `${d.availability.availabilityPct}% expected availability`, fix ? `fix ${qar(fix.capex.totalQar)} (${fix.label.toLowerCase()})` : d.fix?.summary].filter(Boolean).join(" · ") });
    const w = d.whatIf;
    return {
      output: {
        ref,
        circuit: { id: d.id, client: d.client, type: d.type, bandwidth: d.bandwidth, criticality: d.criticality, monthlyQar: d.monthlyQar, ends: d.endNames, liveNow: d.live },
        mainPath: { cables: d.primary.segments, sites: d.primary.sites, km: d.primary.km },
        protection: d.protection ? { cables: d.protection.segments, sites: d.protection.sites, km: d.protection.km, completedFromRecords: d.protection.completed } : null,
        sharedRisk: d.risks.map((r) => ({ kind: r.kind, label: r.label, detail: r.detail, severity: r.severity })),
        score: d.score,
        rank: d.rank,
        availability: { expectedPct: d.availability.availabilityPct, outageMinutesYear: d.availability.outageMinYear, model: d.model },
        whatIf: w ? { element: w.element?.label, cablesDown: w.down, circuitsDown: w.circuits.down.map((c) => c.id), circuitsOnProtection: w.circuits.rerouted.map((c) => c.id), clients: w.clients.map((c) => c.client), creditsQar: w.creditsQar, records: w.records ? { servicesDown: w.records.servicesDown, clients: w.records.clients, monthlyChargesQar: w.records.mrcAffectedQar, creditsIfRestoredInQar: w.records.creditsQar } : null, headline: w.headline, liveNetworkTouched: false } : null,
        fix: d.fix?.found
          ? { summary: d.fix.summary, tier: fix.label, cables: fix.segments, newBuild: fix.newBuild.map(({ points, ...b }) => b), capexQar: fix.capex.totalQar, leadTime: fix.leadTime.label, availabilityAfterPct: d.fix.after.availabilityPct, outageMinutesYearAfter: d.fix.after.outageMinYear, gainMinutesYear: d.fix.gainMinYear, stillShared: fix.residual.map((r) => r.label), options: d.fix.options.map((o) => ({ tier: o.label, capexQar: o.capex.totalQar, recommended: o.recommended, stillShared: o.residual.map((r) => r.label) })) }
          : { summary: d.fix?.summary ?? null },
        aiWorkforce: [...(await agentWork("resilience-offer", d.id)), ...(await agentWork("resilience-build", d.id))],
      },
      rows: 1,
      visuals: [
        kpiTiles(`${d.id} · ${d.client}`, [
          { label: "Shared risk", value: d.severity ? badges(d.badges) : "None", tone: d.severity >= 1 ? "bad" : d.severity ? "warn" : "ok" },
          { label: "Score", value: d.score, tone: d.score >= 100 ? "bad" : d.score ? "warn" : "ok", hint: `${d.criticality} · ${qar(d.monthlyQar)} a month` },
          { label: "Expected outage", value: d.availability.outageMinYear, format: "num1", unit: "min/yr", tone: d.availability.outageMinYear > 60 ? "bad" : "info" },
          fix ? { label: "Fix", value: fix.capex.totalQar, format: "qar", tone: "ai", hint: `${fix.label} · ${fix.leadTime.label.split(":")[0]}` } : null,
          fix ? { label: "Outage after the fix", value: d.fix.after.outageMinYear, format: "num2", unit: "min/yr", tone: "ok" } : null,
        ]),
        d.map,
        w && w.circuits.down.length + w.circuits.rerouted.length
          ? impactGraph(`If ${w.element?.label?.replace(/^Same [a-z ]+: /i, "") ?? "the shared element"} is cut`, {
              center: { label: w.down.length === 1 ? w.down[0] : w.element?.id ?? "shared", sub: w.element?.kind === "site" ? "building lost" : "cut", tone: "bad" },
              nodes: w.clients.map((c) => ({ label: c.client.replace(/\s*\(.*\)$/, ""), sub: c.critical ? "critical" : undefined, down: c.down, rerouted: c.rerouted, critical: c.critical, value: c.monthlyQar })),
              totals: [
                { label: "Circuits down", value: w.circuits.down.length, tone: w.circuits.down.length ? "bad" : "ok" },
                { label: "On protection", value: w.circuits.rerouted.length, tone: "warn" },
                { label: "Credits at 8 h", value: w.creditsQar["8h"], format: "qar", tone: "bad" },
                w.records ? { label: "Services down", value: w.records.servicesDown, tone: "bad" } : null,
              ].filter(Boolean),
              note: "Worked out on the network model and QNBN's records: the live network was not touched.",
            })
          : null,
        fix ? table(`${d.id}: fix options`, d.fix.options.map((o) => ({ Option: o.label, NewBuildKm: o.newBuild.reduce((s, b) => s + b.km, 0), CapexQar: o.capex.totalQar, OutageAfterMin: o.after.outageMinYear, StillShared: o.residual.map((r) => r.label).join("; ") || "nothing", Recommended: o.recommended })), { formats: { CapexQar: "qar" } }) : null,
      ].filter(Boolean),
      args: d.id,
    };
  }
  const v = resilienceOverview();
  const who = args.client ? clientMatch(args.client) : null;
  const st = lower(args.status);
  const cable = String(args.cable ?? "").trim().toUpperCase();
  const audited = cable ? liveAudit().rows : [];
  const riding = cable ? new Set(audited.filter((r) => r.primary.segments.includes(cable) || r.protection?.segments.includes(cable)).map((r) => r.id)) : null;
  const list = v.circuits.filter((c) => (!who || who.some((w) => lower(c.client).includes(w))) && (!riding || riding.has(c.id)) && (st === "all" || (riding && !st) || (st === "critical" ? c.criticality === "critical" && c.severity > 0 : st === "unprotected" ? !c.protected : st === "shared" ? c.protected && c.severity > 0 : c.severity > 0)));
  const t = v.totals;
  const ref = ctx.cite({ label: "QNBN network planning · Resilience audit", title: `${plural(t.withSharedRisk, "protected circuit")} share a cable, duct or building with their backup; ${plural(t.criticalUnprotected, "critical circuit")} on a single path`, detail: `${t.sameCable} same cable · ${t.sameDuct} same duct · ${t.sameSite} same CO/POP · ${t.unprotected} unprotected · ${qar(t.exposureMonthlyQar)} a month on circuits at risk · fixes ${qar(t.fixCapexQar)}` });
  return {
    output: {
      ref,
      totals: t,
      failureModel: v.model,
      circuits: list.slice(0, 20).map((c) => ({ rank: c.rank, id: c.id, client: c.client, criticality: c.criticality, monthlyQar: c.monthlyQar, sharedRisk: badges(c.badges), detail: c.risks.filter((r) => r.severity > 0).map((r) => r.label), score: c.score, outageMinutesYear: c.availability.outageMinYear, fix: c.fix ? { option: c.fix.label, capexQar: c.fix.capexQar, gainMinutesYear: c.fix.gainMinYear ?? null } : null })),
      rule: "QNBN's standard for diverse routing: a second path sharing no duct or chamber with the first. Shared: the same cable on both paths, two cables within 100 m of each other for 300 m or more, or the same central office or POP in the middle of both.",
    },
    rows: list.length,
    visuals: [
      kpiTiles("Shared-route risk", [
        { label: "Sharing risk with backup", value: t.withSharedRisk, of: t.protected, tone: t.withSharedRisk ? "warn" : "ok", hint: `${t.sameCable} same cable · ${t.sameSite} same CO/POP` },
        { label: "Same duct", value: t.sameDuct, tone: t.sameDuct ? "warn" : "ok" },
        { label: "Critical on one path", value: t.criticalUnprotected, tone: t.criticalUnprotected ? "bad" : "ok", hint: `${t.unprotected} unprotected in all` },
        { label: "Monthly value at risk", value: t.exposureMonthlyQar, format: "qar", tone: "warn" },
        { label: "Fixes proposed", value: t.fixCapexQar, format: "qar", tone: "ai", hint: `${Math.round(t.fixGainMinYear).toLocaleString("en-US")} outage minutes a year removed` },
      ]),
      table("Circuits with shared risk, ranked", list.slice(0, 20).map((c) => ({ Rank: c.rank ?? 0, Circuit: c.id, Client: c.client, Risk: badges(c.badges), Score: c.score, FixQar: c.fix?.capexQar ?? 0 })), { formats: { FixQar: "qar" } }),
    ].filter(Boolean),
    args: [args.client, args.cable, args.status].filter(Boolean).join(" · ") || "all circuits",
  };
}

export const views = {
  resilience: {
    describe: "resilience: the shared-route (SRLG) audit of every circuit: where its main path and its protection share a cable, a duct (within 100 m for 300 m or more), a central office or POP, or a landing station, and the critical circuits with no protection, ranked by criticality × severity × monthly value; one circuit with id = its ID (e.g. HMC-HGH-01) gives both paths, what a cut of the shared element takes down, the priced diverse-route fix and what the AI workforce is doing about it (the fix offered to the client, or being built); status = critical, unprotected or shared filters; client = one client's circuits; cable = the circuits riding a cable",
    run: resilienceView,
  },
};
