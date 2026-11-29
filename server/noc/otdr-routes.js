// The NOC's fibre monitoring (QNBN's RFTS and its OTDR) and the OTDR acceptance test of new links, over HTTP: the
// cables the RFTS tests, a cable's live trace against its reference, a break located on the ground, and acceptance
// tests with their printable certificate (server/noc/otdr.js holds the physics and the tests). A degrading cable
// carries the AI workforce's mission on it ("Fix it before it breaks": server/noc/noc-playbooks.js noc.prevent).
import { networkTwin } from "../network-twin.js";
import { qnbn } from "../qnbn.js";
import { acceptanceById, acceptanceTest, acceptanceTests, cablesView, certificateHtml, locateBreak, locatorMap, otdrReady, otdrService, traceFor } from "./otdr.js";

/** The cables with the AI workforce's newest mission on each (missions whose context is the cable). */
async function withWorkforce(view) {
  let list = [];
  try {
    list = (await import("../workflows.js")).workflows.list();
  } catch {
    list = [];
  }
  const byCable = new Map();
  for (const w of list) {
    const c = w.data?.context;
    if (c?.kind === "cable" && c.id && !byCable.has(c.id)) byCable.set(c.id, { id: w.id, status: w.status, statusText: w.statusText ?? null, playbook: c.playbook ?? null });
  }
  return { ...view, cables: view.cables.map((c) => ({ ...c, mission: byCable.get(c.id) ?? null })) };
}

/** The acceptance tests and re-splice tasks (data/noc-otdr.json): loaded, reset and announced as noc.otdr.updated. */
export const service = otdrService;

/** QNBN's order and the cables of its route (a new order's feasibility route, else its service's path). */
function orderOf(id) {
  if (!id) return null;
  try {
    const o = qnbn.order(String(id).trim().toUpperCase());
    if (!o) return null;
    const route = o.feasibility?.route?.segments ?? o.newService?.path ?? (o.service ? qnbn.service(o.service)?.path : null) ?? [];
    return { ...o, route };
  } catch {
    return null;
  }
}

export const routes = [
  {
    method: "GET",
    path: "/api/noc/otdr/cables",
    label: "Fibre monitoring: every cable the RFTS tests, faults first, with the AI workforce's mission on each",
    handler: () => withWorkforce(cablesView()),
  },
  {
    method: "GET",
    path: "/api/noc/otdr/acceptance",
    label: "OTDR acceptance tests, newest first (an order's with ?order=)",
    handler: (req) => acceptanceTests({ order: req.query.order || null }),
  },
  {
    method: "POST",
    path: "/api/noc/otdr/acceptance",
    permission: "missions.manage",
    label: "Run the OTDR acceptance test of a new link",
    handler: async (req, ctx) => {
      const body = req.body ?? {};
      const order = orderOf(body.orderId);
      const segments = Array.isArray(body.segments) && body.segments.length ? body.segments : (order?.route ?? []);
      return acceptanceTest({ orderId: body.orderId ?? null, segments, connectors: body.connectors ?? 2, label: body.label ?? null, fibres: body.fibres ?? null, by: ctx.by, order });
    },
  },
  {
    method: "GET",
    path: "/api/noc/otdr/acceptance/:testId",
    label: "One OTDR acceptance test with its traces",
    handler: async (req) => {
      await otdrReady();
      return acceptanceById(req.params.testId, { traces: true });
    },
  },
  {
    method: "GET",
    path: "/api/noc/otdr/acceptance/:testId/certificate",
    html: true,
    label: "The OTDR acceptance test certificate (printable)",
    handler: (req) => certificateHtml(req.params.testId),
  },
  {
    method: "GET",
    path: "/api/noc/otdr/:segmentId/locate",
    label: "Locate a break or a degradation on a cable from its OTDR trace",
    handler: (req) => {
      const location = locateBreak(req.params.segmentId, { from: req.query.from || null });
      const id = String(req.params.segmentId).trim().toUpperCase();
      return { segmentId: id, status: location?.status ?? networkTwin.entity(`segment:${id}`)?.status ?? "ok", location, map: locatorMap(location) };
    },
  },
  {
    method: "GET",
    path: "/api/noc/otdr/:segmentId",
    label: "A cable's live OTDR trace against its as-built reference",
    handler: (req) => traceFor(req.params.segmentId, { wavelength: req.query.wavelength ?? 1550, from: req.query.from || null, startKm: req.query.startKm ?? null, endKm: req.query.endKm ?? null }),
  },
];
