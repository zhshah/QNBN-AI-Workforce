import { addRules } from "../access.js";
import { SECRET_NAME, secrets } from "../secrets.js";

/**
 * Admin's keys and secrets kept in Azure Key Vault (server/secrets.js): where each one comes from (set in the app, the
 * deployment's, or missing) and its last change, setting, replacing and removing one (write-only: no answer ever carries
 * a value), and a check that the app's identity reads and writes secrets in the vault. Every route is the Global
 * Administrator's alone; every change is audited and every console told (secrets.updated, without values).
 */

addRules({
  changing: [
    ["PUT DELETE", /^\/api\/secrets\/[^/]+$/, "*", "Key Vault: set, replace or remove an integration's key or secret, write-only (Global Administrator only)"],
    ["POST", /^\/api\/secrets\/check$/, "*", "Key Vault: check that the app's identity reads and writes secrets in the vault (Global Administrator only)"],
  ],
  reads: [[/^\/api\/secrets(\/.*)?$/, "*", "Key Vault: where each integration key comes from, never its value (Global Administrator only)"]],
});

/** The extra names a page asks about (?names=A,B): a connection's or webhook's key before anything names it. */
const namesOf = (query) =>
  [
    ...new Set(
      String(query ?? "")
        .split(",")
        .map((n) => n.trim())
        .filter((n) => SECRET_NAME.test(n)),
    ),
  ].slice(0, 25);

export default function register(app, { adminRoute, broadcast }) {
  secrets.on("change", () => broadcast({ type: "secrets.updated" }));
  secrets.start();
  app.get("/api/secrets", (_req, res, next) => (res.set("Cache-Control", "no-store"), next()), adminRoute((req) => secrets.view({ names: namesOf(req.query.names) })));
  app.post("/api/secrets/check", adminRoute((req, identity) => secrets.check(req.body?.url ?? null, identity)));
  app.put("/api/secrets/:name", adminRoute((req, identity) => secrets.set(req.params.name, req.body?.value, identity)));
  app.delete("/api/secrets/:name", adminRoute((req, identity) => secrets.remove(req.params.name, identity)));
}
