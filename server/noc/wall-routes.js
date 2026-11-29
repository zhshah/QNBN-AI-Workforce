// The NOC video wall's route (server/noc/wall.js): everything the wall shows, in one response.
import { wallView } from "./wall.js";

export const routes = [
  {
    method: "GET",
    path: "/api/noc/wall",
    label: "The NOC video wall: the national fibre network, incidents with their SLA clocks, crews in the field, tonight's works and freezes, the KPIs, the alarms and the AI agents at work",
    handler: () => wallView(),
  },
];
