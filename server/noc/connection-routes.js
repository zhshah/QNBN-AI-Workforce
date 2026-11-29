// Network planning → Connection designer: QNBN's sites and places to design with, designs kept as proposals, the
// printable proposal and quotation, and the order a design becomes (with Reem's delivery mission).
import { connections, DESIGNABLE, placesCatalogue, proposalHtml } from "./connection.js";

const ID = /^DS-\d{2}-\d{4,6}$/;
const fail = (status, message) => Object.assign(new Error(message), { status });
const text = (v, max) => String(v ?? "").trim().slice(0, max);
const design = (id) => {
  const d = ID.test(text(id, 20)) ? connections.get(text(id, 20)) : null;
  if (!d) throw fail(404, `No connection design ${text(id, 20) || "with that ID"}`);
  return d;
};
/** An end as the console sends it: a site or place ID or name, "lat, lon", or { lat, lon, name }. */
const endOf = (v) => (v && typeof v === "object" && !Array.isArray(v) ? { id: v.id ? text(v.id, 60) : undefined, lat: Number(v.lat), lon: Number(v.lon), name: v.name ? text(v.name, 80) : undefined } : text(v, 120));

export const routes = [
  { method: "GET", path: "/api/noc/connection/places", label: "Connection designer: QNBN's sites, Qatar's places, the products and clients to design with", handler: () => placesCatalogue() },
  { method: "GET", path: "/api/noc/connection/designs", label: "Connection designer: the designs kept as proposals, newest first", handler: (req) => ({ designs: connections.list({ limit: Math.min(60, Number(req.query.limit) || 30) }) }) },
  {
    method: "POST",
    path: "/api/noc/connection/design",
    permission: "view.operations",
    label: "Connection designer: design a connection (access points, lead-ins, main and diverse routes, loss budget, bill of quantities, price, lead time)",
    handler: (req, ctx) => {
      const b = req.body ?? {};
      return connections.create({ from: endOf(b.from), to: endOf(b.to), product: DESIGNABLE.includes(b.product) ? b.product : "P2P-2", connections: Math.min(48, Math.max(1, Math.round(Number(b.connections) || 1))), client: text(b.client, 80) || null, diverse: b.diverse === true }, { by: ctx.by });
    },
  },
  { method: "GET", path: "/api/noc/connection/:id", label: "Connection designer: one design", handler: (req) => design(req.params.id) },
  { method: "GET", path: "/api/noc/connection/:id/quote", html: true, label: "Connection designer: the QNBN proposal and quotation, to print or save as PDF", handler: (req) => proposalHtml(design(req.params.id)) },
  {
    method: "POST",
    path: "/api/noc/connection/:id/order",
    permission: "missions.start",
    label: "Connection designer: create the order in QNBN's records and start Reem's delivery mission (Ashghal and Gulf FiberWorks over A2A)",
    handler: (req, ctx) => connections.order(design(req.params.id).id, { by: ctx.by, asOperator: ctx.asOperator, startDelivery: req.body?.startDelivery !== false }),
  },
];

export const service = { name: "connection", load: () => connections.load(), start: () => connections.start(), reset: () => connections.reset(), events: connections.events };
