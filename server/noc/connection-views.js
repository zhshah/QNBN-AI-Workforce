// The connection designer's view for Ask and the AI Orchestrator (query_network): a new dark-fibre connection designed on
// the live network twin and kept as a QNBN proposal, so the answer can cite its route, price and lead time.
import { connections } from "./connection.js";
import { kpiTiles } from "../visuals.js";

const clip = (text, max) => {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const qar = (n) => `QAR ${Math.round(n ?? 0).toLocaleString("en-US")}`;
const day = (iso) => (iso ? new Date(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Qatar" }) : null);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
function columnsOf(rows) {
  return Object.keys(rows[0] ?? {}).map((name) => {
    const values = rows.map((r) => r[name]).filter((v) => v != null && v !== "");
    const type = !values.length ? "string" : values.every((v) => typeof v === "number") ? (values.every(Number.isInteger) ? "int" : "real") : values.every((v) => typeof v === "boolean") ? "bool" : values.every((v) => typeof v === "string" && ISO.test(v)) ? "datetime" : "string";
    return { name, type };
  });
}
const table = (title, rows, more = {}) => (rows.length ? { type: "table", title, columns: columnsOf(rows), rows, ...more } : null);

const endItem = (e) => ({
  name: e.name,
  is: e.type === "site" ? `QNBN ${e.kind}` : e.type === "place" ? `${e.kind}, ${e.area}` : "a point on the map",
  network: e.netText,
  access: e.type === "site" ? "its own ODF" : e.access?.name,
  leadIn: e.leadIn ? `${e.leadIn.metres.toLocaleString("en-US")} m ${e.leadIn.existing ? "(existing)" : e.leadIn.drop ? "(drop cable in QNBN's duct)" : `(new: ${e.leadIn.crossings} road crossings, ${e.leadIn.manholes} manholes)`}` : null,
});

export const views = {
  connection_design: {
    describe:
      "connection_design: designs a new dark-fibre connection between `from` and `to` (a QNBN site, a building or place such as Doha Tower, Lusail Boulevard, Sidra Medicine, Hamad Port, Qatar University, or 'lat, lon') for `client` (product and connections optional) on the live network twin: the access points with spare fibres and the lead-ins, the main route and a diverse route that shares no cable or site, the loss budget at 1310/1550 nm against QNBN's acceptance rule with the optic, the bill of quantities and capex, the price at QNBN's published tariff and the lead time against R5; it is kept as a proposal (id DS-…), and `id` reads one back",
    run: async (args, ctx) => {
      let d;
      if (args.id) {
        d = connections.get(String(args.id).trim().toUpperCase());
        if (!d) return { error: `No connection design ${clip(args.id, 20)}: designs are DS-yy-nnnn.` };
      } else {
        if (!args.from || !args.to) return { error: "Give both ends (from and to): a QNBN site, a building or place (for example Doha Tower, Lusail Boulevard, Sidra Medicine) or coordinates such as 25.3203, 51.5294." };
        try {
          d = await connections.create({ from: args.from, to: args.to, product: args.product, connections: args.connections, client: args.client, diverse: true }, { by: null, source: "AI Orchestrator" });
        } catch (error) {
          return { error: error.message };
        }
      }
      const { a, b } = d.ends;
      const lead = d.leadTime.overall;
      const ref = ctx?.cite?.({ label: `QNBN network planning · ${d.id}`, title: `${a.name} ↔ ${b.name}: ${d.route.totalKm} km, ${qar(d.price.mrc)} a month`, detail: [d.client?.name, `${d.connections} × ${d.product} (tariff ${d.tariff})`, d.diverse?.feasible ? (d.diverse.shared.none ? "diverse route shares nothing" : "diverse route partly shared") : "no diverse route", lead.regime === "R5" ? `R5: ${lead.workingDays} working days` : `${lead.workingDays} working days (project)`].filter(Boolean).join(" · ") }) ?? null;
      const output = {
        ref,
        id: d.id,
        client: d.client?.name ?? null,
        product: `${d.product}: ${d.productName} (tariff ${d.tariff})`,
        connections: d.connections,
        fibres: d.fibres,
        from: endItem(a),
        to: endItem(b),
        mainRoute: { km: d.route.totalKm, cables: d.route.segments, through: d.route.siteNames, overlays: d.route.overlays.map((o) => `${o.segment}: ${o.spare} spare fibres for ${o.need}`), thirdPartyWorks: d.route.works.slice(0, 3).map((w) => `${w.id} ${w.holder} on ${w.segment} at ${w.km} km`) },
        diverseRoute: d.diverse?.feasible ? { km: d.diverse.route.totalKm, cables: d.diverse.route.segments, through: d.diverse.route.siteNames, sharesNothing: d.diverse.shared.none, shared: d.diverse.shared.text, secondEntries: [d.diverse.ends.a.leadIn, d.diverse.ends.b.leadIn].filter(Boolean).map((l) => `${l.metres} m`) } : { available: false, reason: d.diverse?.reason ?? "not requested" },
        lossBudget: d.loss.main.wavelengths.map((w) => ({ nm: w.nm, expectedDb: w.expectedDb, limitDb: w.limitDb, marginDb: w.marginDb })),
        acceptanceRule: d.loss.main.rule,
        optic: d.loss.main.optic.why,
        billOfQuantities: d.boq.rows.map((r) => ({ item: r.label, main: r.main, diverse: r.diverse, unit: r.unit })),
        capexQar: d.capex.totalQar,
        paybackMonths: d.capex.paybackMonths,
        price: { monthlyQar: d.price.mrc, setupQar: d.price.nrc, firstYearQar: d.price.firstYear, tariff: d.price.tariff, band: d.price.band, radialKm: d.price.radialKm, minimumTermMonths: d.price.minimumTermMonths, basis: d.price.basis },
        leadTime: { regime: lead.regime, workingDays: lead.workingDays, readyBy: day(lead.dueAt), text: lead.text, mainRoute: d.leadTime.main.regime === "R5" ? `R5: ${d.leadTime.main.workingDays} working days` : `${d.leadTime.main.workingDays} working days` },
        permits: d.permits.map((p) => `${p.authority}: ${p.name} (${p.days} working days) for ${p.end}`),
        warnings: d.warnings,
        proposal: `/api/noc/connection/${d.id}/quote`,
        note: "Kept as a proposal in Network planning → Connection designer, where it can be opened as a QNBN quote and turned into an order.",
      };
      const tiles = kpiTiles(`${d.id} · ${a.name} ↔ ${b.name}`, [
        { label: "Main route", value: d.route.totalKm, format: "num1", unit: "km", tone: "info", hint: `${d.route.segments.length} cables · ${a.netText} ↔ ${b.netText}` },
        { label: "Diverse route", value: d.diverse?.feasible ? d.diverse.route.totalKm : "none", format: d.diverse?.feasible ? "num1" : "text", unit: d.diverse?.feasible ? "km" : undefined, tone: d.diverse?.feasible ? (d.diverse.shared.none ? "ok" : "warn") : "warn", hint: d.diverse?.feasible ? (d.diverse.shared.none ? "shares no cable or site" : "partly shared") : clip(d.diverse?.reason, 70) },
        { label: "Monthly charge", value: d.price.mrc, format: "qar", tone: "ai", hint: `tariff ${d.price.tariff} · ${d.price.band}` },
        { label: "Set-up", value: d.price.nrc, format: "qar" },
        { label: "Ready for service", value: `${lead.workingDays} working days`, format: "text", tone: lead.regime === "R5" ? "ok" : "warn", hint: day(lead.dueAt) },
        { label: "Capex", value: d.capex.totalQar, format: "qar", hint: d.capex.paybackMonths != null ? `pays back in ${d.capex.paybackMonths} months` : null },
      ]);
      return {
        output,
        rows: d.boq.rows.length,
        visuals: [d.map, tiles, table(`${d.id} · bill of quantities`, d.boq.rows.map((r) => ({ Item: r.label, Main: r.main, Diverse: r.diverse, Unit: r.unit })))].filter(Boolean),
        args: `${a.name} ↔ ${b.name}${d.client ? ` · ${d.client.short}` : ""}`,
      };
    },
  },
};
