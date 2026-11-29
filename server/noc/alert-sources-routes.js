// The monitoring integrations' routes (server/noc/alert-sources.js): anyone in operations reads them (never a token);
// a Global Administrator adds one (its token is shown once), changes, deletes, rotates its token and tests a payload.
// The tools themselves call the public endpoint (server/routes-service/noc-inbound.js). Its "change" reaches the
// consoles as noc.sources.updated.
import { alertSources } from "./alert-sources.js";

const body = (req) => (req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {});

export const routes = [
  {
    method: "GET",
    path: "/api/noc/sources",
    permission: "view.operations",
    label: "The NOC's monitoring integrations and the kinds of tool they take alerts from (with how to set each up)",
    handler: () => alertSources.view(),
  },
  {
    method: "POST",
    path: "/api/noc/sources",
    permission: "*",
    label: "Add a monitoring integration (its token is shown once)",
    handler: (req) => alertSources.create(body(req), req.identity ?? null),
  },
  {
    method: "PUT",
    path: "/api/noc/sources/:id",
    permission: "*",
    label: "Change a monitoring integration (name, defaults, severity map, field paths, on or off)",
    handler: (req) => alertSources.update(req.params.id, body(req), req.identity ?? null),
  },
  {
    method: "DELETE",
    path: "/api/noc/sources/:id",
    permission: "*",
    label: "Delete a monitoring integration (its token stops working)",
    handler: (req) => alertSources.remove(req.params.id, req.identity ?? null),
  },
  {
    method: "POST",
    path: "/api/noc/sources/:id/rotate",
    permission: "*",
    label: "Rotate a monitoring integration's token (the new one is shown once)",
    handler: (req) => alertSources.rotate(req.params.id, req.identity ?? null),
  },
  {
    method: "POST",
    path: "/api/noc/sources/:id/test",
    permission: "*",
    label: "Test a monitoring integration with a payload (the kind's sample by default): the alerts it makes, raised when store is true",
    handler: (req) => alertSources.test(req.params.id, { payload: body(req).payload ?? null, store: body(req).store === true }, req.identity ?? null),
  },
];

export const service = { name: "sources", load: () => alertSources.load(), reset: () => alertSources.reset(), events: alertSources };
