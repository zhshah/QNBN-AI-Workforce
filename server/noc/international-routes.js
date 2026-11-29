// International connectivity through GBI (server/noc/international.js): the network, its capacity, circuits and revenue,
// and the subsea fault scenario. A simulated fault raises the monitoring alarm that starts GBI's subsea runbook, as the
// operator who asked for it.
import { events, GBI_RUNBOOK, load, reset, restore, simulate, start, view } from "./international.js";

export const service = { name: "international", load, start, reset, events };

/** Raises the subsea alarm through the edition's runbooks (server/network-alarms.js), as the person who simulated it. */
const raiserFor = (ctx) => async (alarm) => {
  const { networkAlarms } = await import("../network-alarms.js");
  const scenarioId = networkAlarms.view().runbooks.find((r) => r.name === GBI_RUNBOOK)?.id ?? null;
  const run = () => networkAlarms.raise({ text: alarm.text, channel: "console", from: alarm.from ?? ctx.by ?? null, scenarioId });
  return ctx.asOperator ? ctx.asOperator(run) : run();
};

export const routes = [
  {
    method: "GET",
    path: "/api/noc/international",
    label: "International connectivity through GBI: the subsea segments with their capacity and utilisation, the international circuits and their revenue, and any subsea fault",
    handler: () => view(),
  },
  {
    method: "POST",
    path: "/api/noc/international/simulate",
    permission: "missions.start",
    label: "Simulate a subsea fault on a GBI segment: the reroute, the capacity lost, the repair ship's ETA, and the alarm that starts GBI's subsea runbook",
    handler: (req, ctx) => simulate({ segment: req.body?.segment, kind: req.body?.kind || null, km: req.body?.km ?? null, by: ctx.by }, { raise: raiserFor(ctx) }),
  },
  {
    method: "POST",
    path: "/api/noc/international/restore",
    permission: "missions.manage",
    label: "Repair done: the GBI segment back in service and every circuit on its own path",
    handler: (req, ctx) => restore({ by: ctx.by }),
  },
  {
    method: "GET",
    path: "/api/noc/international/offers",
    label: "GBI's spare capacity the AI workforce can offer carriers: per segment sold by the Gbps, the wavelengths left after the restoration headroom, at GBI's carrier rate, and who rides the route",
    handler: () => offers(),
  },
];

/** The spare capacity on each GBI segment that can be sold (server/noc/planning-playbooks.js decides it), the biggest first. */
async function offers() {
  const { capacityFacts } = await import("./planning-playbooks.js");
  const v = view();
  const list = [];
  const held = [];
  for (const s of v.segments) {
    try {
      const f = capacityFacts(s.id, { data: v });
      list.push({ id: s.id, name: s.name, from: s.fromName, to: s.toName, utilisation: s.utilisation, spareGbps: s.spareGbps, keepGbps: f.keep, unit: f.unit, waves: f.waves, offer: `${f.waves} × ${f.unit}G`, ratePerGbpsQar: f.rate, monthlyQar: f.monthly, firstYearQar: f.firstYearQar, customers: f.buyers.map((b) => b.client), carriers: f.carriers });
    } catch (error) {
      held.push({ id: s.id, name: s.name, reason: error.message });
    }
  }
  list.sort((a, b) => b.firstYearQar - a.firstYearQar || a.id.localeCompare(b.id));
  return { at: new Date().toISOString(), offers: list, held };
}
