// Client health (server/noc/client-health.js) over HTTP: every client, or one. Read only: the health follows QNBN's
// records, so it needs no state of its own.
import { clientHealth } from "./client-health.js";
import { dashboards } from "../dashboards.js";

// Client health is part of the CEO's dashboard (Network today › CEO): its permission while it is restricted.
const ceo = () => dashboards.permissionFor("executive");

export const routes = [
  {
    method: "GET",
    path: "/api/noc/clients/health",
    permission: ceo,
    label: "Every client's health: score, tier, drivers, revenue at risk, recommended actions and upsell signals",
    handler: () => clientHealth(),
  },
  {
    method: "GET",
    path: "/api/noc/clients/health/:clientId",
    permission: ceo,
    label: "One client's health: score, drivers, revenue at risk, recommended actions and upsell signals",
    handler: (req) => clientHealth({ client: String(req.params.clientId ?? "").slice(0, 60) }),
  },
];
