import { addRules } from "../access.js";
import { orderIntake } from "../order-intake.js";
import { tmf } from "../tmf.js";
import { workflows } from "../workflows.js";

/**
 * New orders (server/order-intake.js): where each way in stands for Network planning › Orders, looking in Dynamics 365
 * now, starting the orders that were already waiting, trying an order that could not start again, and what Admin ›
 * Processes › New orders offers. The intake starts here: each new order's run is a mission the engine follows.
 */

addRules({
  changing: [
    ["POST", /^\/api\/order-intake\/look$/, "missions.start", "New orders: look in Dynamics 365 now (the process starts for each new order)"],
    ["POST", /^\/api\/order-intake\/waiting\/start$/, "missions.start", "New orders: start the orders that were already waiting in Dynamics 365"],
    ["POST", /^\/api\/order-intake\/orders\/[A-Za-z0-9._-]{1,48}\/retry$/, "missions.start", "New orders: try again to start an order that could not start"],
  ],
  reads: [
    [/^\/api\/order-intake\/options$/, "*", "New orders: the lists, processes and people Admin › Processes › New orders offers (Global Administrator only)"],
    [/^\/api\/order-intake$/, "view.operations", "New orders: where each way in stands, today's orders and the ones that could not start"],
  ],
});

export default async function register(app, { errorRoute, broadcast }) {
  await orderIntake.start({ startRun: (scenario, record) => workflows.start("custom", { scenario, record, trigger: "record" }), missions: workflows, tmf });
  orderIntake.on("change", () => broadcast({ type: "intake.updated" }));
  app.get("/api/order-intake", (_req, res) => res.set("Cache-Control", "no-store").json(orderIntake.view()));
  app.get("/api/order-intake/options", (_req, res) => res.set("Cache-Control", "no-store").json(orderIntake.options()));
  app.post("/api/order-intake/look", errorRoute(() => orderIntake.lookNow()));
  app.post("/api/order-intake/waiting/start", errorRoute(() => orderIntake.startWaiting()));
  app.post("/api/order-intake/orders/:key/retry", errorRoute((req) => orderIntake.retry(req.params.key)));
}
