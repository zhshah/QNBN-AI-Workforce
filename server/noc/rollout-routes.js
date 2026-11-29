// Network planning · Rollout and demand (server/noc/rollout.js): homes, buildings and towers passed and connected by
// municipality against the rollout targets, the demand map and the business case per area. Read-only.
import { demandMap, liveRollout } from "./rollout.js";

export const routes = [
  {
    method: "GET",
    path: "/api/noc/rollout",
    label: "Rollout and demand: homes, buildings and towers on fibre by municipality against the targets, the demand map and the business case per area",
    handler: () => {
      const model = liveRollout();
      return { ...model, map: demandMap(model) };
    },
  },
];
