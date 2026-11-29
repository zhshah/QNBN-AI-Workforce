// Network planning · Resilience (server/noc/resilience.js): the shared-route (SRLG) audit of every circuit, the what-if
// of a shared element cut and the proposed diverse route. The what-if and the fix are analyses on the network model and
// QNBN's records: the live network twin is never changed.
import { circuitDetail, fixWithNote, liveWhatIf, resilienceOverview } from "./resilience.js";

const fail = (status, message) => Object.assign(new Error(message), { status });

export const routes = [
  {
    method: "GET",
    path: "/api/noc/resilience",
    label: "The shared-route (SRLG) audit: every circuit's shared risk between its path and its protection, ranked, with the proposed fix",
    handler: () => resilienceOverview(),
  },
  {
    method: "GET",
    path: "/api/noc/resilience/:circuitId",
    label: "One circuit's shared risk: both paths on the map, the what-if of the shared element and the proposed diverse route",
    handler: (req) => {
      const detail = circuitDetail(req.params.circuitId);
      if (!detail) throw fail(404, `No circuit ${String(req.params.circuitId ?? "").slice(0, 30)} on the network`);
      return detail;
    },
  },
  {
    method: "POST",
    path: "/api/noc/resilience/:circuitId/whatif",
    permission: "view.operations",
    label: "What a cut of a shared element would take down: circuits, clients and service credits (worked out on the model; the live network is not touched)",
    handler: (req) => liveWhatIf(req.params.circuitId, req.body?.element ?? null),
  },
  {
    method: "POST",
    path: "/api/noc/resilience/:circuitId/fix",
    permission: "view.operations",
    label: "The proposed fix with its design note: the diverse route, the new build and its cost, and the availability gained",
    handler: (req) => fixWithNote(req.params.circuitId),
  },
];
