import express from "express";

/**
 * The app and its routers route a path only as it is written. Express routes any case and a trailing slash by default
 * (/API/noc/executive and /api/noc/executive/ reach /api/noc/executive's handler), while Access management
 * (server/access.js) decides on the exact path, so a variant must not reach a handler: it is not found instead.
 */
const ROUTING = { caseSensitive: true, strict: true };

export function createApp() {
  const app = express();
  app.set("case sensitive routing", ROUTING.caseSensitive);
  app.set("strict routing", ROUTING.strict);
  return app;
}

export const createRouter = () => express.Router(ROUTING);
