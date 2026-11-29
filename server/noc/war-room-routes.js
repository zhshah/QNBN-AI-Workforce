// The major-incident war room's HTTP routes (mounted by server/noc/registry.js) and its service (state, the agents' clock
// and the twin's incidents): the war rooms open now, one room, its stages, "Let the agents run it", the client updates,
// the CRA notice, the reason-for-outage report and the damage claim.
import { warRoom } from "./war-room.js";

export const service = { name: "warroom", load: () => warRoom.load(), start: () => warRoom.start(), reset: () => warRoom.reset(), events: warRoom.events };

const ID = /^[A-Z]{2,4}-[A-Z0-9-]{2,24}$/i;
const idOf = (req) => {
  const id = String(req.params.id ?? "").trim();
  if (!ID.test(id)) throw Object.assign(new Error("Give a major incident's ID (NI-… from Live Operations or MI-… from QNBN's records)"), { status: 400 });
  return id.toUpperCase();
};
const text = (value, max) => (value == null ? null : String(value).replace(/\s+/g, " ").trim().slice(0, max) || null);

export const routes = [
  { method: "GET", path: "/api/noc/warroom", label: "Major incidents open now (cuts first), the latest restored with their reason-for-outage reports, and the cuts to rehearse", handler: () => warRoom.list() },
  { method: "GET", path: "/api/noc/warroom/claims", label: "Damage claims raised against the contractors that cut QNBN's cables (in QNBN's claims format; ?status=)", handler: (req) => warRoom.claims({ status: text(req.query?.status, 30) ?? "" }) },
  { method: "GET", path: "/api/noc/warroom/:id", label: "One major incident: stages and timers, impact by priority, credits at stake, crews, client updates and the Ashghal permit", handler: (req) => warRoom.get(idOf(req)) },
  { method: "POST", path: "/api/noc/warroom/:id/stage", permission: "missions.manage", label: "Record the next stage of a major incident's restoration (or a named one)", handler: (req, ctx) => warRoom.stage(idOf(req), { stage: text(req.body?.stage, 20), note: text(req.body?.note, 200), by: ctx.by }) },
  { method: "POST", path: "/api/noc/warroom/:id/autopilot", permission: "missions.start", label: "Let the agents run a major incident's restoration, or take it back", handler: (req, ctx) => warRoom.autopilot(idOf(req), { on: req.body?.on !== false, by: ctx.by, asOperator: ctx.asOperator }) },
  { method: "POST", path: "/api/noc/warroom/:id/update", permission: "messages.send", label: "Rania emails every affected client the same update now", handler: (req, ctx) => warRoom.sendUpdate(idOf(req), { by: ctx.by }) },
  { method: "POST", path: "/api/noc/warroom/:id/cra", permission: "messages.send", label: "Amira notifies the CRA of the major incident (or sends it an update)", handler: (req, ctx) => warRoom.notifyCra(idOf(req), { by: ctx.by }) },
  { method: "POST", path: "/api/noc/warroom/:id/rfo", permission: "missions.manage", label: "Prepare the reason-for-outage report for the duty NOC manager's sign-off", handler: (req, ctx) => warRoom.prepareRfo(idOf(req), { by: ctx.by }) },
  { method: "GET", path: "/api/noc/warroom/:id/rfo", html: true, label: "The reason-for-outage report, printable (?client= one client's own report)", handler: (req) => warRoom.rfoDocument(idOf(req), { client: text(req.query?.client, 40) }) },
  { method: "POST", path: "/api/noc/warroom/:id/rfo/send", permission: "messages.send", label: "Send the reason-for-outage report to every affected client, signed off by the duty NOC manager", handler: (req, ctx) => warRoom.sendRfo(idOf(req), { by: ctx.by }) },
  { method: "POST", path: "/api/noc/warroom/:id/claim", permission: "missions.manage", label: "Raise the damage claim against the contractor that cut the cable", handler: (req, ctx) => warRoom.raiseClaim(idOf(req), { by: ctx.by }) },
  { method: "GET", path: "/api/noc/warroom/:id/claim", html: true, label: "The damage claim letter to the contractor, printable", handler: (req) => warRoom.claimDocument(idOf(req)) },
];
