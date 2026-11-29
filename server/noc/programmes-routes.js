// Network planning → Programmes: batch builds as programmes (real batch orders, the operators' site orders and the
// Ooredoo 5G densification plan), with each site's stage, ETA and blockers.
import { programme, programmes } from "./programmes.js";

const text = (v, max) => String(v ?? "").trim().slice(0, max);

export const routes = [
  { method: "GET", path: "/api/noc/programmes", label: "Programmes: batch builds with their KPIs (sites ready for service, on track, at risk, late, R5)", handler: () => programmes() },
  { method: "GET", path: "/api/noc/programmes/:id", label: "Programmes: one programme with its sites, stages, ETAs, blockers and map", handler: (req) => programme(text(req.params.id, 40)) },
];
