// Network planning · Capacity (server/noc/capacity.js): every cable's fibres lit, reserved, held and spare, when it runs
// out, and the upgrade that relieves it. Read-only: the live twin and QNBN's records are read, nothing is written.
import { cableDetail, capacityOverview, liveCapacity } from "./capacity.js";

const fail = (status, message) => Object.assign(new Error(message), { status });

export const routes = [
  {
    method: "GET",
    path: "/api/noc/capacity",
    label: "Fibre capacity on every cable: lit, reserved and spare fibres, months to exhaustion, the hot list and its upgrades",
    handler: () => capacityOverview(),
  },
  {
    method: "GET",
    path: "/api/noc/capacity/:segmentId",
    label: "One cable's capacity: its fibres, duct route, splice closures, 36-month forecast and upgrade options",
    handler: (req) => {
      const detail = cableDetail(liveCapacity(), req.params.segmentId);
      if (!detail) throw fail(404, `No cable ${String(req.params.segmentId ?? "").slice(0, 30)} on the network`);
      return detail;
    },
  },
];
