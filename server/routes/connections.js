import { addRules } from "../access.js";
import { connectionsView, testConnection, variablesPresent } from "../connections.js";

/**
 * Admin › Connections (server/connections.js): the connections with whether each one's secret is set in the deployment,
 * and Test, are the Global Administrator's alone, like Admin itself. The connections are saved as settings
 * (PUT /api/admin/settings/connections); people and agents use them through the platform actions connection.list and
 * connection.call.
 */

addRules({
  changing: [["POST", /^\/api\/connections\/[^/]+\/test$/, "*", "Connections: test a connected system (a GET with its sign-in)"]],
  reads: [
    [/^\/api\/connections$/, "*", "Connections: every connected system, how it signs in and whether its secret is set"],
    [/^\/api\/connections\/variables$/, "*", "Connections: whether the deployment sets the CONNECTION_… variables named"],
  ],
});

const ID = /^[a-z][a-z0-9-]{1,39}$/;

export default function register(app, { adminRoute }) {
  app.get("/api/connections", (_req, res) => res.set("Cache-Control", "no-store").json(connectionsView()));
  // ?names=CONNECTION_A,CONNECTION_B: present or not (never their values; other names are not answered).
  app.get("/api/connections/variables", (req, res) => res.set("Cache-Control", "no-store").json({ variables: variablesPresent(String(req.query.names ?? "").split(",")) }));
  // A saved connection by its ID, or the one being edited (body.draft) before it is saved.
  app.post(
    "/api/connections/:connectionId/test",
    adminRoute(async (req) => {
      const draft = req.body?.draft && typeof req.body.draft === "object" && !Array.isArray(req.body.draft) ? req.body.draft : null;
      if (!draft && !ID.test(req.params.connectionId)) throw Object.assign(new Error("There is no such connection"), { status: 404 });
      return testConnection(req.params.connectionId, draft);
    }),
  );
}
