import { addRules } from "../access.js";
import { systemHealth } from "../system-health.js";

/**
 * Admin › Monitoring & alerts (server/system-health.js): the health of every service, its incidents, the alert rules'
 * people and deliveries, a test alert and "Check now" are the Global Administrator's alone; whether everything works
 * (the top bar's health dot) anyone with a role may read. The rules themselves are settings (server/monitoring-settings.js).
 */

addRules({
  changing: [["POST", /^\/api\/system-health\/(check|test|incidents\/[^/]+\/acknowledge)$/, "*", "Monitoring & alerts: check every service now, send a test alert, acknowledge an incident"]],
  reads: [
    [/^\/api\/system-health\/summary$/, "role", "Monitoring & alerts: whether every service works (the top bar's health dot)"],
    [/^\/api\/system-health(\/.*)?$/, "*", "Monitoring & alerts: every check, incident, rule and delivery"],
  ],
});

export default function register(app, { adminRoute, errorRoute, broadcast }) {
  app.get("/api/system-health/summary", (_req, res) => res.set("Cache-Control", "no-store").json(systemHealth.summary()));
  app.get("/api/system-health", (_req, res) => res.set("Cache-Control", "no-store").json(systemHealth.view()));
  // ?q=… finds people, groups, an address or a number; ?refs=a,b names the ones a rule already has.
  app.get(
    "/api/system-health/recipients",
    errorRoute((req) => (req.query.refs != null ? systemHealth.recipients(String(req.query.refs).split(",")) : systemHealth.findRecipients(req.query.q))),
  );
  app.post("/api/system-health/check", adminRoute(() => systemHealth.checkNow()));
  app.post("/api/system-health/test", adminRoute((req, identity) => systemHealth.testRule(req.body?.rule, identity)));
  app.post("/api/system-health/incidents/:incidentId/acknowledge", adminRoute((req, identity) => systemHealth.acknowledge(req.params.incidentId, identity, req.body?.note)));
  // Every console's health dot follows the incidents as they open, close and are acknowledged.
  systemHealth.on("change", (summary) => broadcast({ type: "system-health.updated", summary }));
  // The first checks a minute after the start, once every service has started.
  systemHealth.start();
}
