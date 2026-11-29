// The CTO's view (Network today › Technology & resilience): read-only, from the twin, QNBN's records and the AI workforce.
// Its actions start missions through the workforce (POST /api/noc/workforce/start with the cto.* playbooks).
import { technologyBriefHtml, technologyView } from "./technology.js";
import { dashboards } from "../dashboards.js";

// The CTO's dashboard (Network today): its own permission while Admin › Dashboards restricts it.
const cto = () => dashboards.permissionFor("technology");

export const routes = [
  {
    method: "GET",
    path: "/api/noc/technology",
    permission: cto,
    label: "The CTO's view: the network risk index and who in the AI workforce takes each driver down, the engineering work the agents carry, the field partners, the decisions for the CTO, the fixes before failure, the controls on the agents, security in brief, availability, MTTR and MTBF",
    handler: () => technologyView(),
  },
  {
    method: "GET",
    path: "/api/noc/technology/brief",
    html: true,
    permission: cto,
    label: "The CTO's technology and resilience brief, to print or save as PDF",
    handler: async () => technologyBriefHtml(await technologyView()),
  },
];
