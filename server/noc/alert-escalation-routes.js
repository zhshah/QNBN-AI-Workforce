// The escalation policies' routes (server/noc/alert-escalation.js): anyone in operations reads the policies, which
// channels are set up and who can be told; a Global Administrator adds, changes, deletes and tests them. Its service is
// the escalation loop (every 30 seconds); its "change" reaches the consoles as noc.escalation.updated.
import { alertEscalation } from "./alert-escalation.js";

const body = (req) => (req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {});

export const routes = [
  {
    method: "GET",
    path: "/api/noc/escalation",
    permission: "view.operations",
    label: "The NOC's escalation policies, the channels that are set up, who can be told and the AI agents",
    handler: () => alertEscalation.view(),
  },
  {
    method: "POST",
    path: "/api/noc/escalation/policies",
    permission: "*",
    label: "Add an escalation policy for NOC alerts",
    handler: (req) => alertEscalation.create(body(req), req.identity ?? null),
  },
  {
    method: "PUT",
    path: "/api/noc/escalation/policies/:id",
    permission: "*",
    label: "Change an escalation policy for NOC alerts",
    handler: (req) => alertEscalation.update(req.params.id, body(req), req.identity ?? null),
  },
  {
    method: "DELETE",
    path: "/api/noc/escalation/policies/:id",
    permission: "*",
    label: "Delete an escalation policy for NOC alerts",
    handler: (req) => alertEscalation.remove(req.params.id, req.identity ?? null),
  },
  {
    method: "POST",
    path: "/api/noc/escalation/policies/:id/test",
    permission: "*",
    label: "Send a test notification to everyone an escalation policy reaches (nothing escalates)",
    handler: (req) => alertEscalation.test(req.params.id, req.identity ?? null),
  },
];

export const service = { name: "escalation", load: () => alertEscalation.load(), start: () => alertEscalation.start(), stop: () => alertEscalation.stop(), reset: () => alertEscalation.reset(), events: alertEscalation };
