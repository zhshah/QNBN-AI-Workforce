// The NOC's alarm console over HTTP: the raw alarm stream of the last minutes and its root-cause groups
// (server/noc/alarm-storm.js builds the storm from the twin's incidents and correlates it by topology), each with its
// context and the AI workforce's missions on it ("Let Yousef triage": server/noc/noc-playbooks.js).
import { alarmConsole, alarmService } from "./alarm-storm.js";

/** No state on disk; its "change" (a storm arriving, the trickle moving on) reaches the consoles as noc.alarms.updated. */
export const service = alarmService;

export const routes = [
  {
    method: "GET",
    path: "/api/noc/alarms",
    label: "The alarm console: the raw alarm stream and its root-cause groups, with the AI workforce's missions on each",
    handler: (req) => alarmConsole({ minutes: req.query.minutes ?? 60 }),
  },
];
