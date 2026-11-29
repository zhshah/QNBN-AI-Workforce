// The war room's views of the AI's query_network tool (read by server/noc/registry.js): where a major incident stands,
// and its reason-for-outage report, from the same data the console shows.
import { warRoom } from "./war-room.js";

export const views = {
  warroom: {
    describe: "warroom: where a major incident stands (id = NI-… or MI-…; none = the ones open now): its stage of QNBN's fibre-cut runbook with owners and timers, the restoration ETA, the impact by restoration priority (circuits down or on their diverse route, clients, 5G sites, homes), the service credits at stake now and at the ETA, the crews and when the next client update is due",
    run: (args, ctx) => warRoom.aiView(args ?? {}, ctx ?? {}),
  },
  rfo: {
    describe: "rfo: the reason-for-outage report of a major incident (id = NI-… or MI-…; none = the latest; client = one client's own report): summary, timeline, root cause (OTDR location, manhole, the dig permit and its holder), impact and service credits per client, corrective and preventive actions",
    run: (args, ctx) => warRoom.aiRfo(args ?? {}, ctx ?? {}),
  },
};
