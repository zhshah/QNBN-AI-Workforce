// The shift handover's routes (server/noc/handover.js): the latest handover with the history, the rota and the schedule;
// one handover and its print view; write one now (and send it); send one; and the incoming manager's acknowledgement.
// With them, the AI workforce on shift (server/noc/handover-workforce.js): the NOC's "AI workforce" tab, and what the
// workforce did in a shift.
import { shiftHandover } from "./handover.js";
import { workforceInShift, workforceOnShift } from "./handover-workforce.js";

const found = (h, id) => h ?? Promise.reject(Object.assign(new Error(`There is no shift handover ${String(id ?? "").slice(0, 30)}`), { status: 404 }));

export const routes = [
  {
    method: "GET",
    path: "/api/noc/handover",
    label: "The shift handovers: the latest, the last 30, the duty rota and the schedule (07:00 and 19:00 Doha)",
    handler: () => shiftHandover.view(),
  },
  {
    method: "GET",
    path: "/api/noc/handover/workforce",
    label: "The AI workforce on shift: the duty NOC manager, each agent's work now with the people and partners in the loop, approvals waiting and the hand-offs",
    handler: () => workforceOnShift(),
  },
  {
    method: "GET",
    path: "/api/noc/handover/workforce/shift",
    label: "What the AI workforce did in a shift (?from=&to=, default the shift under way): missions, outcomes, hours returned and approvals waiting",
    handler: (req) => workforceInShift({ from: req.query?.from ?? null, to: req.query?.to ?? null }),
  },
  {
    method: "GET",
    path: "/api/noc/handover/:id",
    label: "One shift handover in full",
    handler: (req) => found(shiftHandover.get(req.params.id), req.params.id),
  },
  {
    method: "GET",
    path: "/api/noc/handover/:id/print",
    html: true,
    label: "A shift handover as a printable page (QNBN-branded)",
    handler: (req) => shiftHandover.printHtml(req.params.id),
  },
  {
    method: "POST",
    path: "/api/noc/handover",
    permission: "messages.send",
    label: "Write the shift handover now, from the shift under way to the next (send: true emails it and sends it in Teams to the incoming duty manager)",
    handler: (req, ctx) => shiftHandover.generate({ trigger: "on demand", by: ctx.by, send: req.body?.send === true }),
  },
  {
    method: "POST",
    path: "/api/noc/handover/:id/send",
    permission: "messages.send",
    label: "Send a shift handover to the incoming duty manager by email and in Teams",
    handler: (req, ctx) => shiftHandover.send(req.params.id, { by: ctx.by }),
  },
  {
    method: "POST",
    path: "/api/noc/handover/:id/ack",
    permission: "view.operations",
    label: "The incoming duty manager acknowledges the shift handover",
    handler: (req, ctx) => shiftHandover.acknowledge(req.params.id, { by: ctx.by, note: req.body?.note ?? null }),
  },
];

export const service = { name: "handover", load: () => shiftHandover.load(), start: () => shiftHandover.start(), reset: () => shiftHandover.reset(), events: shiftHandover };
