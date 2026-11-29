// Security in the NOC: Microsoft Sentinel's incidents (cyber and OT), central office access anomalies and power and
// cooling. Contain starts the NCSA runbook as the person; Acknowledge records who has an alert.
import { security } from "./security.js";

export const service = { name: "security", load: () => security.load(), start: () => security.start(), reset: () => security.reset(), events: security };

export const routes = [
  {
    method: "GET",
    path: "/api/noc/security",
    label: "Security: cyber alerts (Microsoft Sentinel), OT alerts (Defender for IoT), central office access anomalies and power and cooling",
    handler: () => security.view(),
  },
  {
    method: "POST",
    path: "/api/noc/security/:alertId/contain",
    permission: "missions.start",
    label: "Contain a security alert: the NCSA runbook starts (contain, confirm with the SOC, report to the National CERT)",
    handler: (req, ctx) => security.contain(req.params.alertId, ctx),
  },
  {
    method: "POST",
    path: "/api/noc/security/:alertId/ack",
    permission: "missions.manage",
    label: "Acknowledge a security alert",
    handler: (req, ctx) => security.acknowledge(req.params.alertId, ctx, { note: typeof req.body?.note === "string" ? req.body.note : "" }),
  },
];
