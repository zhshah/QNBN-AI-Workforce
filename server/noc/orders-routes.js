// Network planning → Order journey: every open order against R5 (gates, blockers, predicted date, free days owed, the
// next owner), chasing a blocker and moving an order on.
import { orderJourney } from "./order-journey.js";

const ORDER = /^SO-\d{2}-\d{4,6}$/;
const fail = (status, message) => Object.assign(new Error(message), { status });
const text = (v, max) => String(v ?? "").trim().slice(0, max);
const orderId = (req) => {
  const id = text(req.params.orderId, 20).toUpperCase();
  if (!ORDER.test(id)) throw fail(404, `No order ${id || "with that ID"}`);
  return id;
};

export const routes = [
  { method: "GET", path: "/api/noc/orders/journey", label: "Order journey: every open order against R5, gate by gate, with its predicted date, blockers and free days owed", handler: () => orderJourney.board() },
  { method: "GET", path: "/api/noc/orders/:orderId/journey", label: "Order journey: one order's gates, blockers, timeline and next owner", handler: (req) => orderJourney.journey(orderId(req)) },
  { method: "POST", path: "/api/noc/orders/:orderId/chase", permission: "messages.send", label: "Order journey: chase what blocks an order (the right agent messages the right party, over A2A or by email)", handler: (req, ctx) => orderJourney.chase(orderId(req), { blocker: text(req.body?.blocker, 30) || null, by: ctx.by }) },
  { method: "POST", path: "/api/noc/orders/:orderId/advance", permission: "missions.manage", label: "Order journey: move an order to its next stage (or a chosen one) in QNBN's records", handler: (req, ctx) => orderJourney.advance(orderId(req), { stage: text(req.body?.stage, 30) || null, by: ctx.by }) },
];

export const service = { name: "orders", load: () => orderJourney.load(), start: () => orderJourney.start(), reset: () => orderJourney.reset(), events: orderJourney.events };
