// The NOC's alert reports (server/noc/alert-reports.js): the report of a range (24h, 7d, 30d or 90d), its CSV (one row
// per alert) and the report emailed to the duty NOC managers or to addresses.
import { alertCentre } from "./alert-centre.js";
import { alertReport, alertReportCsv, rangeOf, sendAlertReport } from "./alert-reports.js";

export const routes = [
  {
    method: "GET",
    path: "/api/noc/reports",
    permission: "view.operations",
    label: "The NOC's alert report (?range=24h|7d|30d|90d): MTTA, MTTR, SLA, by severity, source, shift and assignee, the noisiest resources and the trend",
    handler: async (req) => {
      await alertCentre.load();
      return alertReport({ range: rangeOf(req.query?.range) });
    },
  },
  {
    method: "GET",
    path: "/api/noc/reports/export",
    permission: "view.operations",
    file: true,
    label: "The NOC's alerts of a range as CSV (?range=24h|7d|30d|90d)",
    handler: async (req) => {
      await alertCentre.load();
      return alertReportCsv({ range: rangeOf(req.query?.range) });
    },
  },
  {
    method: "POST",
    path: "/api/noc/reports/send",
    permission: "messages.send",
    label: "Email the NOC's alert report to the duty NOC managers or to addresses",
    handler: async (req) => {
      await alertCentre.load();
      const b = req.body && typeof req.body === "object" ? req.body : {};
      return sendAlertReport({ range: rangeOf(b.range), to: b.to ?? ["duty-managers"] }, req.identity ?? null);
    },
  },
];
