import { addRules } from "../access.js";
import { ACTOR_TYPES, AGGREGATE_BY, AREA, auditLog, auditSettings, CATEGORIES, cleanFilters, EXACT_FIELDS, OUTCOMES, SEVERITIES } from "../audit-log.js";
import { config } from "../config.js";

/**
 * Audit & logs (server/audit-log.js): auditors and Global Administrators read every log of the platform, export it and
 * verify its integrity (view.audit); the console records the pages people open; a Global Administrator applies the
 * retention now. The settings (retention, what is logged) are Admin › Audit & logging's.
 */

const VIEW = /^[a-z][a-z0-9-]{1,40}$/;
const SECTION = /^[a-z0-9][a-z0-9:._-]{0,60}$/i;

addRules({
  changing: [
    ["POST", /^\/api\/audit\/view$/, null, "Audit & logs: record a page a person opened (anyone signed in)"],
    ["POST", /^\/api\/audit\/verify$/, "view.audit", "Audit & logs: verify the log's integrity (its seals and links)"],
    ["POST", /^\/api\/audit\/purge$/, "*", "Audit & logs: remove entries older than the retention now (Global Administrator only)"],
  ],
  reads: [[/^\/api\/audit(\/.*)?$/, "view.audit", "Audit & logs: every log of the platform (read-only)"]],
});

const csvCell = (value) => {
  let text = value == null ? "" : String(value);
  // A spreadsheet never runs a cell as a formula.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};
const CSV_COLUMNS = [
  ["Time (UTC)", (e) => e.at],
  ["Category", (e) => CATEGORIES.find((c) => c.id === e.category)?.label ?? e.category],
  ["Action", (e) => e.action],
  ["Outcome", (e) => e.outcome],
  ["Severity", (e) => e.severity],
  ["Who", (e) => e.actor?.name],
  ["Account", (e) => e.actor?.upn],
  ["Who is", (e) => e.actor?.kind],
  ["Target", (e) => e.target],
  ["Detail", (e) => e.detail],
  ["Source", (e) => e.source],
  ["Correlation ID", (e) => e.correlationId],
  ["Method", (e) => e.request?.method],
  ["Path", (e) => e.request?.path],
  ["Status", (e) => e.request?.status],
  ["Duration (ms)", (e) => (e.request?.ms != null ? Math.round(e.request.ms) : null)],
  ["IP address", (e) => e.request?.ip],
  ["Entry ID", (e) => e.id],
  ["Instance", (e) => e.instance],
  ["Sequence", (e) => e.seq],
  ["Hash", (e) => e.hash],
];

/** The filters of an export in words, for its audit entry: exactly what was taken out. */
export function describeFilters(f) {
  const exact = new Set(f.exact ?? []);
  const text = (field, label, value) => (value ? `${label} ${exact.has(field) ? "is" : field === "ip" ? "starts with" : "contains"} “${value}”` : null);
  const severity = f.severities?.length ? (f.severities.length === 1 ? `severity ${f.severities[0]}` : `severity ${f.severities[0]} and above`) : null;
  return [
    f.categories.length ? f.categories.join(", ") : "every category",
    f.from ? `from ${f.from.slice(0, 16)}` : null,
    f.to ? `to ${f.to.slice(0, 16)}` : null,
    f.outcomes.length ? `outcome ${f.outcomes.join(", ")}` : null,
    severity,
    f.actorKinds?.length ? `who: ${f.actorKinds.join(", ")}` : null,
    f.sources?.length ? `module ${f.sources.join(", ")}` : null,
    text("actor", "person or agent", f.actor),
    text("action", "action", f.action),
    text("target", "target", f.target),
    text("ip", "address", f.ip),
    f.correlationId ? `reference ${f.correlationId}` : null,
    f.q ? `text “${f.q}”` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The filters an export used, as its audit entry's data (only those set). */
const filtersData = (f) => Object.fromEntries(Object.entries({ categories: f.categories, from: f.from, to: f.to, outcomes: f.outcomes, severities: f.severities, actorKinds: f.actorKinds, sources: f.sources, actor: f.actor, action: f.action, target: f.target, ip: f.ip, correlationId: f.correlationId, q: f.q, exact: f.exact }).filter(([, v]) => (Array.isArray(v) ? v.length : v)));

export default function register(app, { broadcast }) {
  // A database that cannot be read right now is a 503 with the reason, never a bare server error.
  const errorRoute = (handler) => async (req, res) => {
    try {
      res.set("Cache-Control", "no-store").json(await handler(req));
    } catch (error) {
      res.status(error.status ?? 503).json({ error: error.status ? error.message : `The audit log could not be read right now: ${error.message}` });
    }
  };
  app.get("/api/audit/catalog", (_req, res) => res.set("Cache-Control", "no-store").json({ area: AREA, categories: CATEGORIES, outcomes: OUTCOMES, severities: SEVERITIES, actorTypes: ACTOR_TYPES, groupBy: AGGREGATE_BY, exactFields: EXACT_FIELDS }));
  app.get(
    "/api/audit",
    errorRoute((req) => auditLog.query(cleanFilters(req.query ?? {}))),
  );
  // Grouped counts of what matches the filters: who did what, which actions, targets, modules or addresses, by day or hour.
  app.get(
    "/api/audit/aggregate",
    errorRoute((req) => auditLog.aggregate(req.query ?? {}, String(req.query.by ?? "actor"), { top: req.query.top, timeZone: config.hotel?.timeZone || "Asia/Qatar" })),
  );
  app.get(
    "/api/audit/stats",
    errorRoute((req) => auditLog.stats(String(req.query.range ?? "24h"), config.hotel?.timeZone || "Asia/Qatar")),
  );
  app.get(
    "/api/audit/status",
    errorRoute(() => auditLog.status()),
  );
  app.post(
    "/api/audit/verify",
    errorRoute((req) => auditLog.verify({ from: req.body?.from ?? null, to: req.body?.to ?? null, identity: req.identity })),
  );
  app.post(
    "/api/audit/purge",
    errorRoute((req) => auditLog.purge(req.identity)),
  );
  // An export is itself an entry: who took which entries out of the platform.
  app.get("/api/audit/export", async (req, res) => {
    try {
      const filters = cleanFilters(req.query ?? {});
      const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
      res.set({ "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="audit-log-${stamp}.csv"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
      res.write(`\ufeff${CSV_COLUMNS.map(([name]) => csvCell(name)).join(",")}\r\n`);
      let count = 0;
      for await (const e of auditLog.rows(filters, 50_000)) {
        res.write(`${CSV_COLUMNS.map(([, value]) => csvCell(value(e))).join(",")}\r\n`);
        count += 1;
      }
      res.end();
      auditLog.record({ category: "data", action: "Exported the audit log", actor: req.identity, target: `${count} entr${count === 1 ? "y" : "ies"}`, detail: describeFilters(filters), source: "audit-log", severity: "medium", data: { filters: filtersData(filters) } });
    } catch (error) {
      if (!res.headersSent) res.status(503).json({ error: `The audit log could not be read: ${error.message}` });
      else res.end();
    }
  });
  // The console says which page someone opened (Admin › Audit & logging can turn this off).
  app.post("/api/audit/view", (req, res) => {
    const view = String(req.body?.view ?? "");
    if (!VIEW.test(view)) return res.status(400).json({ error: "Which page?" });
    if (auditSettings.value("pageViews")) {
      const section = SECTION.test(String(req.body?.section ?? "")) ? String(req.body.section) : null;
      const title = String(req.body?.title ?? "")
        .replace(/[\u0000-\u001f\u007f]/g, " ")
        .trim()
        .slice(0, 120);
      auditLog.record({ category: "activity", action: `Opened ${title || view}`, actor: req.identity, target: section ? `${view} › ${section}` : view, source: "console" });
    }
    res.status(204).end();
  });
  // Every console's Audit & logs page reads again when the log grows (no content is pushed: it is read with view.audit).
  let last = 0;
  let timer = null;
  auditLog.on("entry", (e) => {
    // This page's own reads (logged when every read is) would otherwise refresh it again and again.
    if (e.action === "Read" && /^\/api\/audit(\/|$)/.test(e.path ?? "")) return;
    const wait = Math.max(0, 3_000 - (Date.now() - last));
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      last = Date.now();
      broadcast({ type: "audit.updated" });
    }, wait);
    timer.unref?.();
  });
}
