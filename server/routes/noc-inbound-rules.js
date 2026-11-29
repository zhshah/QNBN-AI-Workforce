import { addRules } from "../access.js";

/**
 * Monitoring tools post their alerts to the NOC on a public endpoint (server/routes-service/noc-inbound.js), proved by
 * each integration's own token: Access management lists it as open on purpose. Any ID matches here (Access management's
 * coverage check tries the route with a sample ID); the endpoint itself answers 404 to an ID that is not an integration's.
 */
addRules({
  changing: [["POST", /^\/api\/public\/alerts\/[^/]+$/, null, "A monitoring tool sends alerts to the NOC (proved by the source's token)"]],
});

export default function register() {}
