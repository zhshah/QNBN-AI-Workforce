// Ask's and the AI Orchestrator's view of international connectivity through GBI (server/noc/international.js).
import { barsOf, kpiTiles, mapOf } from "../visuals.js";
import { GULF_BBOX, view } from "./international.js";
import { agentWork } from "./planning-playbooks.js";

const qar = (n) => `QAR ${Math.round(n ?? 0).toLocaleString("en-US")}`;
const pct = (v, d = 1) => (v == null ? "n/a" : `${(v * 100).toFixed(d)}%`);
const lower = (text) => String(text ?? "").trim().toLowerCase();
const when = (iso) => (iso ? new Date(iso).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Qatar" }) : null);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
function columnsOf(rows) {
  return Object.keys(rows[0] ?? {}).map((name) => {
    const values = rows.map((r) => r[name]).filter((v) => v != null && v !== "");
    const type = !values.length ? "string" : values.every((v) => typeof v === "number") ? (values.every(Number.isInteger) ? "int" : "real") : values.every((v) => typeof v === "boolean") ? "bool" : values.every((v) => typeof v === "string" && ISO.test(v)) ? "datetime" : "string";
    return { name, type };
  });
}
const table = (title, rows, more = {}) => (rows.length ? { type: "table", title, columns: columnsOf(rows), rows, ...more } : null);
const TONE = { fault: "cut", down: "cut", rerouting: "reroute", ok: "focus" };

export const views = {
  international: {
    describe:
      "international: Gulf Bridge International (GBI, part of QNBN Group): its subsea segments across the Gulf (landing places, design and lit capacity in Tbps, utilisation and spare), the international circuits on each (wavelengths, IPLC, Ethernet and IP transit for the operators, hyperscalers and carriers) with their monthly revenue, the terrestrial routes (Doha to Al Khobar through the Abu Samra border POP, the North Express Route across Iraq) and any subsea fault being worked (rerouted and waiting capacity, the repair ship's ETA, the permit, the clients told); id or cable = one segment (S1–S13, MENA, NER, T1, QB), with the AI workforce selling its spare capacity; client = one customer's circuits",
    run: async (args = {}, ctx) => {
      const v = view();
      const key = String(args.id ?? args.cable ?? "").trim().toUpperCase();
      const words = lower(args.search);
      const one = v.segments.find((s) => s.id === key) ?? (words ? v.segments.find((s) => lower(s.id) === words || lower(s.name).includes(words)) : null);
      const who = lower(args.client) || (!one ? words : "");
      let circuits = v.circuits;
      if (one) circuits = circuits.filter((c) => c.path.includes(one.id) || c.protection?.includes(one.id) || c.via?.includes(one.id));
      if (who) circuits = circuits.filter((c) => lower(c.client).includes(who) || lower(c.clientId) === who || lower(c.type).includes(who));
      const segments = one ? [one] : v.segments;
      const f = v.fault;
      const ref = ctx.cite({
        label: "GBI international network",
        title: one ? `${one.id} · ${one.name}: ${one.litTbps} Tbps lit, ${pct(one.utilisation)} used` : `GBI: ${v.totals.exit.litTbps} Tbps lit out of Qatar, ${pct(v.totals.exit.utilisation)} used · ${v.totals.circuits} international circuits, ${qar(v.totals.monthlyQar)} a month`,
        detail: [f ? `${f.kindLabel} on ${f.segment} since ${when(f.at)}: ${f.impact.gbps.restored + f.impact.gbps.protection + f.impact.gbps.bgp}G moved, ${f.impact.gbps.waiting}G waiting, repair in ${f.repair.etaDays} days` : "No subsea fault", v.terrestrial.up ? "terrestrial route via Abu Samra up" : `terrestrial route down (${v.terrestrial.cut.join(", ")} cut on QNBN's long-haul)`, "capacities, circuits and revenue are demonstration data"].join(" · "),
      });
      const rows = circuits.slice(0, 25).map((c) => ({ id: c.id, client: c.client, type: c.type, service: c.service, bandwidth: c.bandwidth, from: c.fromName, to: c.destination, path: c.path.join(" > "), protection: c.protection ? c.protection.join(" > ") : c.mode, monthlyQar: c.monthlyQar, status: c.status, ...(c.how ? { how: c.how, via: c.via?.join(" > ") ?? null, reason: c.reason } : {}) }));
      const output = {
        ref,
        facts: { system: v.facts.system, readyForService: v.facts.rfs, lengthKm: v.facts.lengthKm, landings: v.facts.landings, design: v.facts.design, group: v.facts.group, latest: v.facts.milestones.at(-1) },
        exitCapacity: v.totals.exit,
        revenue: { monthlyQar: v.totals.monthlyQar, annualQar: v.totals.annualQar, itemisedMonthlyQar: v.totals.itemisedMonthlyQar, carriersMonthlyQar: v.totals.carriersMonthlyQar, byCustomerType: v.totals.byType },
        hottest: v.totals.hottest,
        segments: segments.map((s) => ({ id: s.id, name: s.name, system: s.system, kind: s.kind, from: s.fromName, to: s.toName, lengthKm: s.lengthKm, fibrePairs: s.pairs, designTbps: s.designTbps, litTbps: s.litTbps, usedTbps: s.usedTbps, utilisationPct: Math.round(s.utilisation * 1000) / 10, spareGbps: s.spareGbps, circuits: s.circuits, carriersGbps: s.carriersGbps, monthlyQar: s.monthlyQar, status: s.status, ...(s.note ? { note: s.note } : {}) })),
        circuits: rows,
        terrestrial: v.terrestrial,
        backhaul: v.backhaul,
        fault: f
          ? { id: f.id, segment: f.segment, name: f.segmentName, kind: f.kindLabel, cause: f.cause, km: f.km, since: when(f.at), runbook: f.runbook, mission: f.missionId, impact: f.impact, repair: { ship: f.repair.ship.name, from: f.repair.depot.name, distanceKm: f.repair.distanceKm, onSite: when(f.repair.onSiteAt), restored: when(f.repair.restoredAt), etaDays: f.repair.etaDays, permit: f.repair.permit }, clientsTold: f.notifications.map((n) => ({ client: n.client, by: n.by, at: when(n.at), sent: n.sent })) }
          : null,
        demo: v.demo,
        ...(one ? { aiWorkforce: await agentWork("gbi-capacity", one.id) } : {}),
      };
      const subsea = v.segments.filter((s) => s.kind === "subsea" || s.id === "T1" || s.id === "NER");
      const visuals = [
        kpiTiles(one ? `${one.id} · ${one.name}` : "GBI international network", one
          ? [
              { label: "Lit capacity", value: one.litTbps, format: "num1", unit: "Tbps", tone: "info", hint: `design ${one.designTbps} Tbps` },
              { label: "Utilisation", value: Math.round(one.utilisation * 1000) / 10, format: "pct", tone: one.utilisation >= 0.9 ? "bad" : one.utilisation >= 0.8 ? "warn" : "ok", hint: `${one.spareGbps}G spare` },
              { label: "Circuits", value: one.circuits, tone: "info", hint: `${one.carriersGbps}G more for carriers` },
              { label: "Revenue a month", value: one.monthlyQar, format: "qar", tone: "ai" },
              { label: "State", value: one.status === "ok" ? "In service" : one.status === "fault" ? "Fault" : one.status === "down" ? "Down" : "Carrying reroutes", format: "text", tone: one.status === "ok" ? "ok" : one.status === "rerouting" ? "warn" : "bad" },
            ]
          : [
              { label: "Lit out of Qatar", value: v.totals.exit.litTbps, format: "num1", unit: "Tbps", tone: "info", hint: "Gulf Ring, north trunk and Abu Samra" },
              { label: "Utilisation", value: Math.round(v.totals.exit.utilisation * 1000) / 10, format: "pct", tone: v.totals.exit.utilisation >= 0.85 ? "warn" : "ok", hint: `hottest ${v.totals.hottest?.id} at ${pct(v.totals.hottest?.utilisation)}` },
              { label: "International circuits", value: v.totals.circuits, tone: "info", hint: `${(v.totals.gbps / 1000).toFixed(2)} Tbps itemised` },
              { label: "Revenue a month", value: v.totals.monthlyQar, format: "qar", tone: "ai", hint: `${qar(v.totals.annualQar)} a year` },
              { label: "Subsea fault", value: f ? `${f.segment} · ${f.impact.gbps.waiting}G waiting` : "None", format: "text", tone: f ? "bad" : "ok", hint: f ? `repair in ${f.repair.etaDays} days` : null },
            ]),
        barsOf("Utilisation by segment", subsea.map((s) => [`${s.id} · ${s.name.split(":")[0]}`, Math.round(s.utilisation * 1000) / 10]), { label: "Segment", value: "UtilisationPct", format: "pct", limit: 14 }),
        table(one ? `Circuits on ${one.id}` : "International circuits", rows.map((c) => ({ Circuit: c.id, Client: c.client, Service: `${c.service} ${c.bandwidth}`, To: c.to, Status: c.status, MonthlyQar: c.monthlyQar })), { formats: { MonthlyQar: "qar" } }),
        mapOf("GBI across the Gulf", {
          bbox: GULF_BBOX,
          lines: [
            ...v.segments.filter((s) => s.id !== "QB").map((s) => ({ id: s.id, points: s.points, tone: TONE[s.status] ?? "focus", label: s.id, dashed: s.kind === "terrestrial" })),
            ...(f?.reroutes ?? []).filter((r) => r.how === "restored").map((r, i) => ({ id: `R${i + 1}`, points: r.points, tone: "reroute", label: `${r.gbps}G moved`, dashed: true })),
          ],
          points: [
            ...v.nodes.filter((n) => n.kind === "landing" && n.lon < 61).map((n) => ({ id: n.id, lat: n.lat, lon: n.lon, kind: "site", tone: "info", label: n.place, detail: `${n.country} · ${n.partner ?? ""}` })),
            ...(f ? [{ id: f.id, lat: f.lat, lon: f.lon, kind: "fault", tone: "bad", label: `${f.kindLabel} · ${f.segment}`, pulse: true }] : []),
          ],
          legend: [
            { tone: "focus", label: "GBI segments" },
            ...(f ? [{ tone: "cut", label: "Fault" }, { tone: "reroute", label: "Restored capacity" }] : []),
          ],
          caption: "Landing places are public record; routes are indicative",
        }),
      ].filter(Boolean);
      return { output, rows: rows.length + segments.length, visuals, args: one ? one.id : who || "all" };
    },
  },
};
