import { access } from "../access.js";
import { auditLog } from "../audit-log.js";
import { config } from "../config.js";
import { barPoints, bars, capital, CATEGORY_LABEL, col, finding, kpi, n, pct, plural, table } from "./kit.js";
import { DAY, dateTime, periodWords } from "./periods.js";

/**
 * The compliance summary: how the audit log is kept (store, retention, integrity, what it logs), how access is guarded
 * (route coverage, sign-in, other organisations, Global Administrators), the reports run and exported, and the findings
 * an audit would raise.
 */

const READS = { sensitive: "Exports, downloads and call recordings", all: "Every read of the API" };
const onOff = (value) => (value ? "On" : "Off");
const AUDIT_PAGE = { view: "audit", section: "overview", label: "Open Audit & logs" };
const AUDIT_SETTINGS = { view: "admin", section: "area:audit-logging", label: "Open Admin › Audit & logging" };
const ACCESS_PAGE = { view: "access", section: "overview", label: "Open Access management" };

/** The newest entry of the audit log's own upkeep (an integrity check, a removal of old entries) in the last 90 days. */
const latestUpkeep = (run, filters) =>
  run.safe(
    "the audit log",
    async () => {
      const result = await auditLog.query({ category: "system", source: "audit-log", ...filters, from: new Date(run.now - 90 * DAY).toISOString(), limit: 1 });
      return result.items[0] ?? null;
    },
    null,
  );

const ago = (ms, now) => {
  const days = Math.floor((now - ms) / DAY);
  return days <= 0 ? "today" : days === 1 ? "yesterday" : `${n(days)} days ago`;
};

export async function compliance(run) {
  const reports = { source: "reports" };
  const [status, byCategory, before, verifyEntry, purgeEntry, ran, ranBefore, exported, sent, reportActions, view] = await Promise.all([
    run.safe("the audit log's status", () => auditLog.status(), null),
    run.audit({}, "category", { top: 20 }),
    run.totals({}, { previous: true }),
    // "Verified the audit log's integrity" and "The audit log's integrity check found a problem" both.
    latestUpkeep(run, { action: "integrity" }),
    latestUpkeep(run, { action: "Removed old audit entries", exact: ["action"] }),
    run.totals({ ...reports, action: "Ran the" }),
    run.totals({ ...reports, action: "Ran the" }, { previous: true }),
    run.totals({ ...reports, action: "Exported the" }),
    run.totals({ ...reports, action: "Sent the" }),
    run.audit(reports, "action"),
    run.safe("Access management", () => access.view(), null),
  ]);
  const hosted = Boolean(config.publicHost);
  const tz = run.timeZone;

  // The latest integrity check: this instance's own, or the newest in the log (any instance).
  const checks = [status?.lastVerify ? { at: Date.parse(status.lastVerify.at), ok: Boolean(status.lastVerify.ok), by: null } : null, verifyEntry ? { at: Date.parse(verifyEntry.at), ok: verifyEntry.outcome === "success", by: verifyEntry.actor?.name ?? null } : null].filter(Boolean).sort((a, b) => b.at - a.at);
  const lastCheck = checks[0] ?? null;
  const verifiedLately = Boolean(lastCheck?.ok && run.now - lastCheck.at <= 30 * DAY);
  const purge = status?.lastPurge ? { at: Date.parse(status.lastPurge.at), removed: status.lastPurge.removed } : purgeEntry ? { at: Date.parse(purgeEntry.at), removed: purgeEntry.data?.removed ?? null } : null;
  const coverage = view?.coverage ?? null;
  const unmapped = coverage?.unmapped ?? [];
  const admins = (view?.assignments ?? []).filter((a) => a.active && a.roleId === "global-admin" && a.principalType !== "external");
  const standing = (view?.risks ?? []).filter((r) => /standing/i.test(r.title));
  const signIn = view ? Boolean(view.signIn?.required) : Boolean(config.access.requireSignIn);
  const tenants = view?.external?.tenants ?? [];
  const settings = status?.settings ?? {};
  const sql = status?.store === "sql";

  const integrityText = !lastCheck ? "Not verified in 90 days" : lastCheck.ok ? `Verified ${ago(lastCheck.at, run.now)}` : `A problem was found ${ago(lastCheck.at, run.now)}`;
  const kpis = [
    kpi("store", "Audit log store", null, { unit: "text", text: status ? (sql ? "Azure SQL Database" : "A local file") : "Not known", tone: !status ? "neutral" : sql ? "ok" : hosted ? "warn" : "neutral", hint: status?.total != null ? `${plural(status.total, "entry", "entries")} kept` : null }),
    kpi("retention", "Entries kept for", status?.retentionDays ?? null, { unit: "text", text: status ? `${n(status.retentionDays)} days` : "Not known", hint: status?.oldest ? `Oldest ${dateTime(Date.parse(status.oldest), tz)}` : null }),
    kpi("entries", "Entries in the period", byCategory?.total, { previous: before?.total }),
    kpi("integrity", "Integrity", null, { unit: "text", text: integrityText, tone: !lastCheck ? "warn" : !lastCheck.ok ? "bad" : verifiedLately ? "ok" : "warn" }),
    kpi("routes", "Changing routes with a rule", coverage ? pct(coverage.mapped, coverage.routes) : null, { unit: "pct", text: coverage ? null : "Measured at the start", tone: coverage ? (unmapped.length ? "warn" : "ok") : "neutral", hint: coverage ? `${n(coverage.mapped)} of ${n(coverage.routes)}` : null }),
    kpi("global-admins", "Global Administrators", view ? admins.length : null, { tone: !view ? "neutral" : admins.length === 0 ? "bad" : admins.length > 3 ? "warn" : "ok" }),
    kpi("sign-in", "Sign-in", null, { unit: "text", text: signIn ? "Required" : "Not required", tone: signIn ? "ok" : hosted ? "bad" : "warn" }),
    kpi("reports-run", "Reports run", ran?.total, { previous: ranBefore?.total, hint: `${n(exported?.total)} exported · ${n(sent?.total)} sent` }),
  ];
  const charts = [bars({ id: "entries-by-category", title: "Entries by category", series: [{ key: "count", label: "Entries" }], points: barPoints(byCategory?.rows, { max: 14 }) })];

  const facts = (rows) => rows.filter(([, value]) => value != null).map(([item, value]) => ({ item, value: String(value) }));
  const tables = [
    table({
      id: "audit-log",
      title: "The audit log",
      columns: [col("item", "What"), col("value", "Now")],
      rows: status
        ? facts([
            ["Store", sql ? `Azure SQL Database (${status.table ?? "dbo.AuditLog"})` : `The file ${status.file} (no database set up)`],
            ["Entries kept", n(status.total)],
            ["Oldest entry", status.oldest ? dateTime(Date.parse(status.oldest), tz) : "None yet"],
            ["Kept for", `${n(status.retentionDays)} days`],
            ["Waiting to be written", status.pending ? `${n(status.pending)}${status.error ? ` (${status.error})` : ""}` : "None"],
            ["Last integrity check", lastCheck ? `${dateTime(lastCheck.at, tz)}: ${lastCheck.ok ? "every seal and link checks out" : "a problem was found"}${lastCheck.by ? ` (${lastCheck.by})` : ""}` : "Not in the last 90 days"],
            ["Last removal of old entries", purge ? `${dateTime(purge.at, tz)}${purge.removed != null ? `: ${plural(purge.removed, "entry", "entries")} removed` : ""}` : "Not in the last 90 days"],
          ])
        : [],
      empty: "The audit log's status could not be read.",
    }),
    table({
      id: "logged",
      title: "What is logged",
      description: "Admin › Audit & logging. Every change and every refusal is always logged.",
      columns: [col("setting", "Setting"), col("value", "Value")],
      rows: status
        ? facts([
            ["Log the pages people open", onOff(settings.pageViews)],
            ["Log reads", READS[settings.reads] ?? settings.reads],
            ["Log every AI model call", onOff(settings.aiCalls)],
            ["Also write each entry to the container's log", onOff(settings.consoleStream)],
          ]).map((r) => ({ setting: r.item, value: r.value }))
        : [],
      empty: "The audit log's settings could not be read.",
    }),
    table({
      id: "by-category",
      title: "Entries per category",
      columns: [col("category", "Category"), col("count", "Entries", "count"), col("failures", "Failed", "count"), col("denied", "Refused", "count"), col("last", "Last", "time")],
      rows: (byCategory?.rows ?? []).map((r) => ({ category: CATEGORY_LABEL[r.key] ?? r.key, count: r.count, failures: r.failures, denied: r.denied, last: r.last, _drill: run.drill(r.key) })),
      empty: "Nothing was logged in this period.",
    }),
    table({
      id: "access-controls",
      title: "Access controls",
      columns: [col("item", "What"), col("value", "Now")],
      rows: facts([
        ["Sign-in", signIn ? "Required (Microsoft Entra ID)" : "Not required"],
        ["The app", hosted ? `Hosted at ${config.publicHost}` : "This machine only"],
        ["Other organisations allowed", view ? (tenants.length ? plural(tenants.length, "organisation") : "None") : null],
        ["Their default role", view ? (view.external?.defaultRole?.name ?? "None") : null],
        ["Global Administrators", view ? `${n(admins.length)} (${n(admins.filter((a) => !a.expiresAt).length)} standing)` : null],
        ["Changing routes with a permission rule", coverage ? `${n(coverage.mapped)} of ${n(coverage.routes)}` : "Measured when the app starts"],
      ]),
    }),
    table({ id: "unmapped-routes", title: "Changing routes without a permission rule", description: "Only Global Administrators may call them until they have a rule.", columns: [col("route", "Route")], rows: unmapped.map((route) => ({ route })), empty: coverage ? "Every changing route has a permission rule." : "Route coverage is measured when the app starts." }),
    table({
      id: "reports-activity",
      title: "Reports run, exported and sent",
      columns: [col("action", "Action"), col("count", "Times", "count"), col("last", "Last", "time")],
      rows: (reportActions?.rows ?? []).map((r) => ({ action: r.key, count: r.count, last: r.last, _drill: run.drill("all", { sources: ["reports"], action: r.key, exact: ["action"] }) })),
      more: reportActions?.more,
      empty: "No report was run in this period.",
    }),
  ];

  const findings = [];
  if (lastCheck && !lastCheck.ok) findings.push(finding("high", "The audit log's integrity check found a problem", `On ${dateTime(lastCheck.at, tz)}: an entry was changed or is missing. Open Audit & logs to see which.`, { go: AUDIT_PAGE }));
  else if (!verifiedLately) findings.push(finding("medium", "The audit log's integrity was not verified in the last 30 days", lastCheck ? `The last check was on ${dateTime(lastCheck.at, tz)}.` : "Verify it in Audit & logs: every entry's seal and its link to the one before are checked.", { go: AUDIT_PAGE }));
  if (unmapped.length) findings.push(finding("medium", `${capital(plural(unmapped.length, "changing route"))} without a permission rule`, `${unmapped.slice(0, 5).join(", ")}${unmapped.length > 5 ? " and more" : ""}: only Global Administrators may call them.`, { go: ACCESS_PAGE }));
  if (admins.length > 3) findings.push(finding("medium", `${n(admins.length)} Global Administrators`, "Keep three or fewer: give the others a narrower role, or a time-bound assignment.", { go: { view: "access", section: "users", label: "Open Access management › Users" } }));
  for (const r of standing) findings.push(finding("medium", r.title, r.detail, { go: ACCESS_PAGE }));
  if (!signIn && hosted) findings.push(finding("high", "Sign-in is not required", "The hosted app does not enforce Microsoft Entra ID sign-in (ACCESS_REQUIRE_SIGN_IN): changes are not tied to each person's own roles.", { go: ACCESS_PAGE }));
  if (status && !sql && hosted) findings.push(finding("medium", "The audit log is kept in a local file", "The hosted app has no Azure SQL Database for it: set SQL_SERVER and SQL_DATABASE so the log is kept apart from the app.", { go: AUDIT_SETTINGS }));
  if (status?.pending && status.error) findings.push(finding("medium", `${capital(plural(status.pending, "entry", "entries"))} waiting for Azure SQL`, `${status.error}: they are kept in the spool file and written once the database is back.`, { go: AUDIT_PAGE }));
  if (status && settings.aiCalls === false) findings.push(finding("info", "AI model calls are not logged one by one", "Admin › Audit & logging › Log every AI model call is off: the AI meter still counts them.", { go: AUDIT_SETTINGS }));
  if (status && settings.pageViews === false) findings.push(finding("info", "The pages people open are not logged", "Admin › Audit & logging › Log the pages people open is off.", { go: AUDIT_SETTINGS }));

  const storeWords = status ? (sql ? "Azure SQL Database" : "a local file") : "an unknown store";
  const summary = `The audit log is kept in ${storeWords}${status ? ` for ${n(status.retentionDays)} days (${plural(status.total, "entry", "entries")})` : ""}; ${lastCheck ? (lastCheck.ok ? `its integrity was verified ${ago(lastCheck.at, run.now)}` : `its last integrity check found a problem`) : "its integrity was not verified in the last 90 days"}. ${coverage ? `${n(coverage.mapped)} of ${n(coverage.routes)} changing routes have a permission rule, sign-in` : "Sign-in"} is ${signIn ? "required" : "not required"}${view ? ` and ${plural(admins.length, "Global Administrator")} ${admins.length === 1 ? "is" : "are"} assigned` : ""}. ${capital(plural(ran?.total, "report"))} run and ${n(exported?.total)} exported over ${periodWords(run.period)}.`;
  return {
    summary,
    kpis,
    charts,
    tables,
    findings,
    links: [
      { label: "Admin › Audit & logging", view: "admin", section: "area:audit-logging" },
      { label: "Audit & logs", view: "audit", section: "overview" },
      { label: "Access management", view: "access", section: "overview" },
    ],
  };
}
