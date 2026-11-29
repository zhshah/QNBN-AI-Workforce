// The Alert centre's routes (server/noc/alert-centre.js): the alerts with the console's filters and counts, the summary,
// one alert in full, a person's own alert, and what people do with them (acknowledge, assign, escalate, resolve, reopen,
// comment, triage by the NOC agent, suppress, and the same for several at once). Its service starts the bridges from the
// network twin, the runbook alarms and platform health (server/noc/alert-bridges.js); its "change" reaches the consoles
// as noc.alerts.updated.
import { alertCentre } from "./alert-centre.js";
import { alertEscalation } from "./alert-escalation.js";
import { startBridges, stopBridges } from "./alert-bridges.js";
import { shifts } from "./shifts.js";

const body = (req) => (req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {});
/** The person a request acts as, as an alert's timeline names them. */
const actorOf = (req, ctx) => {
  const id = req.identity ?? null;
  return { kind: "person", id: id?.id ?? null, name: id?.name ?? ctx?.by ?? "A person", upn: id?.upn ?? null };
};
const WAIT_MS = 10_000;

export const routes = [
  {
    method: "GET",
    path: "/api/noc/alerts",
    permission: "view.operations",
    label: "The Alert centre: the alerts (?status=open,acknowledged&severity=critical&source=&q=&assignee=me&from=&to=&limit=200) with the counts",
    handler: async (req) => {
      await alertCentre.load();
      return alertCentre.list(req.query ?? {}, req.identity ?? null);
    },
  },
  {
    method: "GET",
    path: "/api/noc/alerts/summary",
    permission: "view.operations",
    label: "The Alert centre's summary: the counts, by severity and source, the last 24 hours, today's MTTA and MTTR and who is on call",
    handler: async (req) => {
      await alertCentre.load();
      return alertCentre.summary(req.identity ?? null);
    },
  },
  {
    method: "GET",
    path: "/api/noc/alerts/:id",
    permission: "view.operations",
    label: "One alert in full: its timeline, the NOC agent's triage, the related alerts and its incident",
    handler: (req) => alertCentre.detail(req.params.id),
  },
  {
    method: "POST",
    path: "/api/noc/alerts",
    permission: "missions.start",
    label: "Raise an alert by hand in the NOC's Alert centre",
    handler: async (req, ctx) => {
      await alertCentre.load();
      return alertCentre.createManual(body(req), actorOf(req, ctx));
    },
  },
  {
    method: "POST",
    path: "/api/noc/alerts/bulk",
    permission: "missions.manage",
    label: "Acknowledge, resolve or assign several alerts at once",
    handler: async (req, ctx) => {
      await alertCentre.load();
      return alertCentre.bulk(body(req), actorOf(req, ctx));
    },
  },
  {
    method: "POST",
    path: "/api/noc/alerts/:id/acknowledge",
    permission: "missions.manage",
    label: "Acknowledge an alert (its escalation stops)",
    handler: async (req, ctx) => ({ alert: alertCentre.acknowledge(req.params.id, actorOf(req, ctx), { note: body(req).note ?? null }) }),
  },
  {
    method: "POST",
    path: "/api/noc/alerts/:id/assign",
    permission: "missions.manage",
    label: "Assign an alert to a person or an AI agent",
    handler: async (req, ctx) => ({ alert: await alertCentre.assign(req.params.id, body(req).assignee, actorOf(req, ctx)) }),
  },
  {
    method: "POST",
    path: "/api/noc/alerts/:id/escalate",
    permission: "missions.manage",
    label: "Escalate an alert now: the next level of its escalation policy is told",
    handler: async (req, ctx) => ({ alert: await alertCentre.escalate(req.params.id, actorOf(req, ctx), { note: body(req).note ?? null }) }),
  },
  {
    method: "POST",
    path: "/api/noc/alerts/:id/resolve",
    permission: "missions.manage",
    label: "Resolve an alert with its code (fixed, false positive, duplicate, external, cleared by itself, other)",
    handler: async (req, ctx) => ({ alert: alertCentre.resolve(req.params.id, actorOf(req, ctx), { code: body(req).code, note: body(req).note ?? null }) }),
  },
  {
    method: "POST",
    path: "/api/noc/alerts/:id/reopen",
    permission: "missions.manage",
    label: "Reopen a resolved alert",
    handler: async (req, ctx) => ({ alert: alertCentre.reopen(req.params.id, actorOf(req, ctx), { note: body(req).note ?? null }) }),
  },
  {
    method: "POST",
    path: "/api/noc/alerts/:id/comment",
    permission: "view.operations",
    label: "Comment on an alert",
    handler: async (req, ctx) => ({ alert: alertCentre.comment(req.params.id, actorOf(req, ctx), { text: body(req).text }) }),
  },
  {
    method: "POST",
    path: "/api/noc/alerts/:id/triage",
    permission: "missions.start",
    label: "Ask the NOC agent to triage an alert now (the impact on the network twin, related alerts, the runbook and a recommendation)",
    handler: async (req, ctx) => {
      const run = alertCentre.triage(req.params.id, { actor: actorOf(req, ctx), asOperator: ctx?.asOperator ?? null, force: true });
      const alert = await Promise.race([run, new Promise((resolve) => setTimeout(() => resolve(null), WAIT_MS).unref?.())]);
      run.catch(() => {});
      return { alert: alert ?? alertCentre.get(req.params.id) };
    },
  },
  {
    method: "POST",
    path: "/api/noc/alerts/:id/suppress",
    permission: "missions.manage",
    label: "Suppress an alert for some minutes (a maintenance window): its repeats are counted and nobody is told",
    handler: async (req, ctx) => ({ alert: alertCentre.suppress(req.params.id, actorOf(req, ctx), { minutes: body(req).minutes, reason: body(req).reason }) }),
  },
];

export const service = {
  name: "alerts",
  load: () => Promise.all([alertCentre.load(), shifts.load(), alertEscalation.load()]),
  start: () => {
    startBridges().catch((error) => console.error("[noc alerts] the bridges could not start:", error.message));
  },
  stop: () => {
    stopBridges();
    alertCentre.stop();
  },
  reset: () => alertCentre.reset(),
  events: alertCentre,
};
