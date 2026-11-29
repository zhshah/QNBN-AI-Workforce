import { access, addRules } from "../access.js";
import { auditLog } from "../audit-log.js";
import { CATEGORIES, mayManage, missingPermission, permissionLabel, reportOf, REPORTS } from "../reports/catalog.js";
import { MAX_RECIPIENTS, reportCsv, runReport, sendReport } from "../reports/engine.js";
import { clip } from "../reports/kit.js";
import { MAX_CUSTOM_DAYS, PERIODS, zoneOf } from "../reports/periods.js";
import { FREQUENCIES, MAX_SCHEDULES, SCHEDULE_PERIODS, schedules } from "../reports/schedules.js";

/**
 * Reports (server/reports): the platform's own reports on security, access, administration, people, the AI agents, AI
 * usage and cost, approvals, communications, integrations, health, the NOC and compliance. People with Audit & logs
 * (view.audit) run and export the reports their permissions allow; emailing and scheduling them are the Global
 * Administrator's alone. Every run, export, email and schedule change is in the audit log.
 */

addRules({
  changing: [
    ["POST PUT DELETE", /^\/api\/reports\/schedules(\/[^/]+(\/run)?)?$/, "*", "Reports: scheduled reports: create, change, delete and send now (Global Administrators only)"],
    ["POST", /^\/api\/reports\/[^/]+\/send$/, "*", "Reports: email a report (Global Administrators only)"],
  ],
  reads: [
    [/^\/api\/reports\/schedules(\/.*)?$/, "*", "Reports: scheduled reports and their deliveries (Global Administrators only)"],
    [/^\/api\/reports(\/.*)?$/, "view.audit", "Reports: the platform's reports, run and exported (read-only)"],
  ],
});

const REPORT_ID = /^[a-z][a-z0-9-]{1,40}$/;
const TABLE_ID = /^[a-z][a-z0-9-]{0,59}$/i;
const fail = (message, status, extra = {}) => Object.assign(new Error(message), { status, ...extra });

/** One query value (the first when repeated), trimmed and cut. */
function param(req, name, max = 80) {
  const value = req.query?.[name];
  const text = Array.isArray(value) ? value[0] : value;
  return typeof text === "string" ? text.trim().slice(0, max) : "";
}
const periodInput = (req) => ({ period: param(req, "period", 20), from: param(req, "from", 40), to: param(req, "to", 40) });

/** A report the person may run: 404 for no such report, 403 (naming the permission) for one their roles don't allow. */
function runnable(id, identity) {
  const report = REPORT_ID.test(String(id ?? "")) ? reportOf(id) : null;
  if (!report) throw fail(`There is no report “${clip(id, 40)}”`, 404);
  const missing = missingPermission(report, identity);
  if (missing) throw fail(`${report.title} needs the “${permissionLabel(missing)}” permission`, 403, { denied: true, permission: missing, permissionLabel: permissionLabel(missing) });
  return report;
}

/** Emailing and scheduling reports: a Global Administrator's (the route rules say so too). */
function mustManage(identity) {
  if (!mayManage(identity)) throw fail("Emailing and scheduling reports are for Global Administrators", 403, { denied: true, permission: "*", permissionLabel: "Global Administrator" });
}

function reply(res, error) {
  res.set("Cache-Control", "no-store");
  if (error?.status) return res.status(error.status).json({ error: error.message, ...(error.errors ? { errors: error.errors } : {}), ...(error.denied ? { denied: true, permission: error.permission, permissionLabel: error.permissionLabel } : {}) });
  console.error("[reports]", error?.stack ?? error);
  return res.status(500).json({ error: `Reports could not do that: ${clip(error?.message ?? error, 200)}` });
}

const json = (handler) => async (req, res) => {
  try {
    const out = await handler(req, req.identity ?? access.identity(req));
    res.set("Cache-Control", "no-store").json(out);
  } catch (error) {
    reply(res, error);
  }
};

/** The library: every report (locked ones say why), the periods, and whether this person emails and schedules reports. */
async function catalog(identity) {
  const counts = await schedules.counts().catch(() => new Map());
  return {
    categories: CATEGORIES,
    reports: REPORTS.map((r) => {
      const missing = missingPermission(r, identity);
      return { id: r.id, title: r.title, category: r.category, description: r.description, icon: r.icon, sources: r.sources, permissions: r.permissions, ...(missing ? { locked: true, lockedReason: `Needs the “${permissionLabel(missing)}” permission` } : {}), scheduled: counts.get(r.id) ?? 0 };
    }),
    periods: PERIODS.map(({ id, label }) => ({ id, label })),
    canManage: mayManage(identity),
    timeZone: zoneOf(),
    schedule: { frequencies: FREQUENCIES, periods: PERIODS.filter((p) => SCHEDULE_PERIODS.includes(p.id)).map(({ id, label }) => ({ id, label })) },
    limits: { customDays: MAX_CUSTOM_DAYS, recipients: MAX_RECIPIENTS, schedules: MAX_SCHEDULES },
  };
}

export default function register(app) {
  app.get(
    "/api/reports",
    json((_req, identity) => catalog(identity)),
  );

  // ---- scheduled reports (Global Administrators): registered before /api/reports/:id ----
  app.get(
    "/api/reports/schedules",
    json((_req, identity) => {
      mustManage(identity);
      return schedules.view();
    }),
  );
  app.post(
    "/api/reports/schedules",
    json((req, identity) => {
      mustManage(identity);
      return schedules.create(req.body, identity);
    }),
  );
  app.put(
    "/api/reports/schedules/:scheduleId",
    json((req, identity) => {
      mustManage(identity);
      return schedules.update(req.params.scheduleId, req.body, identity);
    }),
  );
  app.delete(
    "/api/reports/schedules/:scheduleId",
    json((req, identity) => {
      mustManage(identity);
      return schedules.remove(req.params.scheduleId, identity);
    }),
  );
  app.post(
    "/api/reports/schedules/:scheduleId/run",
    json((req, identity) => {
      mustManage(identity);
      return schedules.runNow(req.params.scheduleId, identity);
    }),
  );

  // ---- a report: run, exported, emailed ----
  app.get(
    "/api/reports/:id",
    json(async (req, identity) => {
      const report = runnable(req.params.id, identity);
      const doc = await runReport(report.id, periodInput(req), { identity });
      auditLog.record({ category: "data", action: `Ran the ${report.title} report`, actor: identity, target: `Reports › ${report.title}`, detail: doc.period.label, source: "reports", severity: "info", data: { reportId: report.id, period: doc.period.id, from: doc.period.from, to: doc.period.to } });
      return doc;
    }),
  );
  // An export is itself an entry: who took which report out of the platform.
  app.get("/api/reports/:id/export", async (req, res) => {
    try {
      const identity = req.identity ?? access.identity(req);
      const report = runnable(req.params.id, identity);
      const tableId = param(req, "table", 60) || null;
      if (tableId && !TABLE_ID.test(tableId)) throw fail("Which table?", 400);
      const doc = await runReport(report.id, periodInput(req), { identity });
      const { text, filename, rows } = reportCsv(doc, tableId);
      res.set({ "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${filename}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }).send(text);
      const table = tableId ? doc.tables.find((t) => t.id === tableId) : null;
      auditLog.record({ category: "data", action: `Exported the ${report.title} report`, actor: identity, target: `Reports › ${report.title}${table ? ` › ${table.title}` : ""}`, detail: `${doc.period.label} · ${rows} row${rows === 1 ? "" : "s"}${table ? "" : ` in ${doc.tables.length} tables`}`, source: "reports", severity: "medium", data: { reportId: report.id, period: doc.period.id, from: doc.period.from, to: doc.period.to, table: tableId } });
    } catch (error) {
      reply(res, error);
    }
  });
  app.post(
    "/api/reports/:id/send",
    json(async (req, identity) => {
      mustManage(identity);
      const report = runnable(req.params.id, identity);
      const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
      const { sent } = await sendReport(report.id, { period: String(body.period ?? ""), from: String(body.from ?? ""), to: String(body.to ?? ""), recipients: body.recipients }, identity);
      return { sent };
    }),
  );

  schedules.start();
}
