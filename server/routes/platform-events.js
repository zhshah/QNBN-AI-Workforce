import { access, addRules } from "../access.js";
import { platformEvents } from "../platform-events.js";
import { defineEventTypes } from "../platform-events-wiring.js";
import { webhooks } from "../webhooks.js";

/**
 * The platform's events and the outbound webhooks (Integration Hub › Events and › Outbound webhooks). Anyone with a role
 * reads the catalog of event types (the Designer's "When something happens" offers them); the live stream and an event's
 * envelope need View operations; the subscriptions and their deliveries need Manage integrations, and creating, changing,
 * deleting, testing, rotating and resuming them are the Global Administrator's alone. Every change is audited
 * (server/webhooks.js), and no read ever returns a signing secret.
 *
 * Live: { type: "platform.event", event: { id, type, summary, occurredAt, source, correlationId } } for each event, at
 * most 20 a second (the console reads the rest when it opens the stream), and { type: "webhooks.updated" } on changes.
 */

// The subscription's ID is checked by the handlers (an unknown one is a 404); any ID here keeps the rule Global
// Administrator only, which Access management's coverage check (access.measure) confirms with its sample IDs.
const WEBHOOKS = /^\/api\/integrations\/webhooks(\/[^/]+(\/(test|rotate|resume))?)?$/;
addRules({
  changing: [["POST PUT DELETE", WEBHOOKS, "*", "Integration Hub › Outbound webhooks: create, change, delete, test, resume or rotate a subscription's signing secret (Global Administrator only)"]],
  reads: [
    [/^\/api\/platform-events\/catalog$/, "role", "Platform events: the event types and their fields"],
    [/^\/api\/platform-events(\/[^/]+)?$/, "view.operations", "Platform events: the live stream and an event's envelope"],
    [/^\/api\/integrations\/webhooks(\/.*)?$/, "integrations.manage", "Integration Hub › Outbound webhooks: the subscriptions and their deliveries"],
  ],
});

const EVENT_ID = /^EV-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PATTERN = /^(\*|[a-z][a-z0-9-]*(\.[a-z0-9-]+){0,3}(\.\*)?)$/;
const LIVE_PER_SECOND = 20;

/** The stream's query: ?types=a.b,c.*&correlationId=WF-…&since=ISO&limit=1..1000. */
function streamQuery(query) {
  const types = String(query.types ?? "")
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 20);
  const wrong = types.filter((t) => !PATTERN.test(t));
  if (wrong.length) throw Object.assign(new Error(`Not an event type: ${wrong.slice(0, 3).join(", ")} (module.event, or module.* for all of a module's)`), { status: 400 });
  const since = query.since ? String(query.since) : null;
  if (since && !Number.isFinite(Date.parse(since))) throw Object.assign(new Error("since: a date and time (ISO 8601)"), { status: 400 });
  const limit = Math.min(1000, Math.max(1, Math.round(Number(query.limit) || 100)));
  const correlationId = String(query.correlationId ?? "").trim().slice(0, 120) || null;
  return { types: types.length ? types : null, correlationId, since, limit };
}

export default async function register(app, { adminRoute, errorRoute, broadcast }) {
  defineEventTypes();
  webhooks.useAudit((identity, entry) => access.audit(identity, entry));
  await webhooks.load();
  webhooks.start();

  // Every console following the stream gets each event as it happens (a flood beyond 20 a second is not pushed).
  let second = 0;
  let pushed = 0;
  platformEvents.on("event", (event) => {
    const now = Math.floor(Date.now() / 1000);
    if (now !== second) [second, pushed] = [now, 0];
    if (++pushed > LIVE_PER_SECOND) return;
    broadcast({ type: "platform.event", event: { id: event.id, type: event.type, summary: event.summary, occurredAt: event.occurredAt, source: event.source, correlationId: event.correlationId } });
  });
  webhooks.on("change", () => broadcast({ type: "webhooks.updated" }));

  // ---- the events ----
  app.get("/api/platform-events/catalog", (_req, res) => res.set("Cache-Control", "no-store").json({ types: platformEvents.catalog() }));
  app.get(
    "/api/platform-events",
    errorRoute((req) => ({ events: platformEvents.recent(streamQuery(req.query ?? {})) })),
  );
  app.get(
    "/api/platform-events/:eventId",
    errorRoute((req) => {
      const event = EVENT_ID.test(req.params.eventId) ? platformEvents.get(req.params.eventId) : null;
      if (!event) throw Object.assign(new Error("That event is no longer kept: the platform keeps its last 1,000"), { status: 404 });
      return { event };
    }),
  );

  // ---- the outbound webhooks ----
  app.get("/api/integrations/webhooks", adminRoute(() => webhooks.list()));
  // The JSON schema to paste into Power Automate's or Logic Apps' HTTP trigger, for some types (before saving).
  app.get(
    "/api/integrations/webhooks/schema",
    errorRoute((req) => webhooks.schema(req.query?.types, req.query?.format)),
  );
  app.get("/api/integrations/webhooks/:webhookId", adminRoute((req) => ({ webhook: webhooks.view(req.params.webhookId) })));
  app.get("/api/integrations/webhooks/:webhookId/deliveries", adminRoute((req) => webhooks.deliveries(req.params.webhookId)));
  app.post("/api/integrations/webhooks", adminRoute((req, identity) => webhooks.create(req.body ?? {}, identity)));
  app.put("/api/integrations/webhooks/:webhookId", adminRoute((req, identity) => webhooks.update(req.params.webhookId, req.body ?? {}, identity)));
  app.delete("/api/integrations/webhooks/:webhookId", adminRoute((req, identity) => webhooks.remove(req.params.webhookId, identity)));
  app.post("/api/integrations/webhooks/:webhookId/test", adminRoute((req, identity) => webhooks.test(req.params.webhookId, identity)));
  app.post("/api/integrations/webhooks/:webhookId/rotate", adminRoute((req, identity) => webhooks.rotate(req.params.webhookId, identity)));
  app.post("/api/integrations/webhooks/:webhookId/resume", adminRoute((req, identity) => webhooks.resume(req.params.webhookId, identity)));
}
