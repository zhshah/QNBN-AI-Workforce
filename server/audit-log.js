import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { settings } from "./settings.js";
import { sql, sqlConfigured, sqlPool, sqlReason, sqlStatus } from "./sql.js";

/**
 * The audit log: one append-only record of everything that happens on the platform (sign-ins, security refusals, access
 * and settings changes, what people do, what the AI agents do, approvals, AI model calls, messages, integrations, NOC
 * alerts, data exports and the system itself), kept in Azure SQL Database (table dbo.AuditLog, created by the app).
 *
 * - Every entry is sealed when it is recorded: a SHA-256 hash of its fields and of the entry before it (a hash chain per
 *   running instance of the app), so an entry changed or removed later shows when the log is verified.
 * - Entries are written in small batches; while the database cannot be reached they wait in a local spool file
 *   (AUDIT_LOG_FILE) and go to the database, in order, once it is back. Nothing is lost on a restart.
 * - Without a database (SQL_SERVER and SQL_DATABASE not set) the spool file is the log itself.
 * - Each entry is also written to the container's log as one "AUDIT {json}" line (Log Analytics, Microsoft Sentinel),
 *   and every hour an "AUDIT-ANCHOR" line records the chain's latest hash outside the database.
 * - Entries older than the retention (Admin › Audit & logging) are removed once a day, and that removal is itself logged.
 *
 * record() never throws and never waits: callers log and move on.
 */

const IN_TESTS = Boolean(process.env.NODE_TEST_CONTEXT);
// AUDIT_LOG_FILE: the spool (or, without a database, the log itself). The tests use a temporary one.
export const AUDIT_FILE = process.env.AUDIT_LOG_FILE || (IN_TESTS ? path.join(os.tmpdir(), `audit-log-${process.pid}.jsonl`) : path.join(import.meta.dirname, "..", "data", "audit-log.jsonl"));
export const GENESIS = "0".repeat(64);
const BATCH = 50;
const FLUSH_MS = 1_000;
const RETRY_MAX_MS = 5 * 60_000;
const RING = 1_000;
const MAX_MEMORY = 200_000;
const PER_MINUTE = 3_000;
const MAX_DATA = 4_000;
const DAY = 86_400_000;

/** A time zone's offset from UTC now, in minutes (0 for one this runtime doesn't know). */
export function zoneOffsetMinutes(timeZone, at = Date.now()) {
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(at)).map((p) => [p.type, p.value]));
    const wall = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour) % 24, Number(parts.minute));
    return Math.round((wall - Math.floor(at / 60_000) * 60_000) / 60_000);
  } catch {
    return 0;
  }
}

export const AREA = "Audit & logging";

export const CATEGORIES = [
  { id: "signin", label: "Sign-ins & sessions", description: "Who signed in and out, when, from which address and browser." },
  { id: "security", label: "Security", description: "Refused requests (not signed in, a missing permission, a request from another site), previews as a colleague, connector keys and guardrails that stepped in." },
  { id: "access", label: "Access & roles", description: "Roles, role assignments (time-bound ones too, and when they start and end), designated approvers and the AI agents' permissions." },
  { id: "admin", label: "Administration", description: "Every setting, integration, branding, page, process and agent change made in Admin, the Designer and the Agent Studio." },
  { id: "activity", label: "User activity", description: "What people do in the app: each change they make, with its result, and the pages they open." },
  { id: "agent", label: "AI agents", description: "Missions, agent jobs, the tools the agents used and the platform actions they ran, with their outcome." },
  { id: "approval", label: "Approvals & human in the loop", description: "Requests for approval and their decisions (in the app, Microsoft Teams or email), escalations, hand-offs and tasks for people." },
  { id: "case", label: "Cases & parties", description: "End-to-end jobs with customers, partners and suppliers: what each party was asked, chases, replies and outcomes." },
  { id: "ai", label: "AI model usage", description: "Every call to an AI model: the workload, model, tokens, cost and how long it took." },
  { id: "communication", label: "Communications", description: "Emails, SMS, WhatsApp and Teams messages, in and out, and phone calls." },
  { id: "integration", label: "Integrations", description: "Dynamics 365, Microsoft Fabric, connections, webhooks, signals, TM Forum Open APIs, Copilot and partners' agents." },
  { id: "noc", label: "NOC & alerts", description: "Network alarms and incidents, alerts from monitoring tools, their escalations and the NOC's shifts." },
  { id: "data", label: "Data access & exports", description: "Exports, downloads, reports and call recordings people opened." },
  { id: "system", label: "System", description: "Starts and stops, service health, errors, and the audit log's own upkeep (retention, integrity checks)." },
];
const CATEGORY_IDS = new Set(CATEGORIES.map((c) => c.id));
/** Who an entry's actor is: a person, an AI agent, the platform itself, one of its services, another organisation's person, a connector key, a partner or someone not signed in. */
export const ACTOR_TYPES = ["person", "agent", "system", "service", "external", "key", "partner", "anonymous"];
const ACTOR_TYPE_SET = new Set(ACTOR_TYPES);
const SOURCE = /^[a-z0-9][a-z0-9._-]{0,59}$/i;
/** The filters that can match a value exactly (`exact`): a summary row or a report's row opens exactly its own entries. */
export const EXACT_FIELDS = ["actor", "action", "target", "ip", "severity"];
const EXACT_SET = new Set(EXACT_FIELDS);
export const OUTCOMES = ["success", "failure", "denied", "info"];
const OUTCOME_SET = new Set(OUTCOMES);
export const SEVERITIES = ["info", "low", "medium", "high", "critical"];
const SEVERITY_SET = new Set(SEVERITIES);
const DEFAULT_SEVERITY = { success: "info", info: "info", failure: "low", denied: "medium" };
const ACTOR_KINDS = { "signed-in": "person", presenter: "person", person: "person", anonymous: "anonymous", service: "service", agent: "agent", system: "system", external: "external", key: "key", partner: "partner" };
const SECRET_KEY = /pass(word)?|secret|token|api[-_]?key|authori[sz]ation|cookie|signature|credential|connection[-_]?string|sas|private[-_]?key/i;

export const auditSettings = settings.define({
  id: "audit.logging",
  title: "Audit log",
  area: AREA,
  description:
    "Everything that happens on the platform is recorded in the audit log, in Azure SQL Database (table dbo.AuditLog): sign-ins, refusals, every change people make, what the AI agents do, approvals, AI model calls, messages, integrations, NOC alerts, exports and the system itself. Each entry is sealed with a hash of the one before, so a change or a gap shows when the log is verified. Auditors read it in Audit & logs.",
  read: "admin",
  fields: [
    { key: "retentionDays", label: "Keep entries for", type: "number", integer: true, min: 30, max: 3650, unit: "days", default: 365, help: "Older entries are removed once a day (the removal is logged). Up to 10 years." },
    { key: "pageViews", label: "Log the pages people open", type: "toggle", default: true },
    {
      key: "reads",
      label: "Log reads",
      type: "select",
      options: [
        { value: "sensitive", label: "Exports, downloads and call recordings" },
        { value: "all", label: "Every read of the API (large volumes)" },
      ],
      default: "sensitive",
      help: "Every change and every refusal is always logged.",
    },
    { key: "aiCalls", label: "Log every AI model call", type: "toggle", default: true, help: "The workload, model, tokens and cost of each call (never the prompt or the answer)." },
    { key: "consoleStream", label: "Also write each entry to the container's log", type: "toggle", default: true, help: "One AUDIT line per entry in Log Analytics (ContainerAppConsoleLogs), for Microsoft Sentinel or another SIEM." },
  ],
});

/** The request an entry is recorded in (set by the audit middleware): who, from where, which call. */
export const auditContext = new AsyncLocalStorage();

const clean = (value) =>
  String(value ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const opt = (value, max) => {
  const text = clean(value).slice(0, max);
  return text || null;
};
const int = (value) => (Number.isFinite(Number(value)) && value !== null && value !== "" ? Math.max(-2_147_483_648, Math.min(2_147_483_647, Math.round(Number(value)))) : null);
const sha256 = (text) => createHash("sha256").update(text, "utf8").digest("hex");
const newId = () => `AE-${Date.now().toString(36).toUpperCase()}-${randomBytes(4).toString("hex").toUpperCase()}`;
const INSTANCE = (opt(`${process.env.CONTAINER_APP_REVISION || "local"}/${process.env.CONTAINER_APP_REPLICA_NAME || os.hostname()}/${Date.now().toString(36)}`, 120) ?? "local").replace(/\s/g, "");

/** Secrets never reach the log: keys that look like one are redacted, long texts cut, the whole kept small. */
export function cleanData(value, depth = 0) {
  if (value == null) return null;
  if (typeof value === "string") return value.length > 500 ? `${value.slice(0, 500)}…` : value;
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Date) return value.toISOString();
  if (depth > 3) return "…";
  if (Array.isArray(value)) return value.slice(0, 25).map((v) => cleanData(v, depth + 1));
  if (typeof value === "object") {
    const out = {};
    for (const [key, v] of Object.entries(value).slice(0, 40)) out[key] = SECRET_KEY.test(key) ? "[redacted]" : cleanData(v, depth + 1);
    return out;
  }
  return String(value);
}

function dataJson(value) {
  if (value == null) return null;
  try {
    const text = JSON.stringify(cleanData(value));
    if (!text || text === "{}" || text === "null") return null;
    return text.length <= MAX_DATA ? text : JSON.stringify({ truncated: true, keys: Object.keys(value ?? {}).slice(0, 30) });
  } catch {
    return null;
  }
}

/** Who did it, from an identity (server/access.js), an agent, a service or a name. */
export function actorOf(a) {
  if (!a) return { kind: "system", name: "System", upn: null, id: null };
  if (typeof a === "string") return { kind: "system", name: opt(a, 200) ?? "System", upn: null, id: null };
  if (a.kind === "view-as") {
    const real = a.presenter ?? {};
    return { kind: "person", name: opt(`${real.name ?? a.signedInAs ?? "Someone"} (viewing as ${a.name ?? "a colleague"})`, 200), upn: opt(real.upn ?? a.signedInAs, 200), id: opt(real.id, 100) };
  }
  const kind = ACTOR_KINDS[a.kind] ?? (a.kind ? opt(a.kind, 24) : "person");
  return { kind, name: opt(a.name ?? a.displayName ?? a.label, 200) ?? (kind === "anonymous" ? "Not signed in" : "Unknown"), upn: opt(a.upn ?? a.signedInAs ?? a.email, 200), id: opt(a.id ?? a.oid ?? a.key, 100) };
}

/** The fields a hash covers, in a fixed order (exactly as they are stored). */
export function canonical(e) {
  return JSON.stringify([e.id, e.instance, e.seq, e.at, e.category, e.action, e.outcome, e.severity, e.actorKind, e.actorName, e.actorUpn, e.actorId, e.target, e.detail, e.source, e.correlationId, e.method, e.path, e.status, e.durationMs, e.ip, e.userAgent, e.data]);
}
export const sealOf = (e) => sha256(`${e.prev}|${canonical(e)}`);

/** An entry as the API shows it. */
export function entryView(e) {
  let data = null;
  try {
    data = e.data ? JSON.parse(e.data) : null;
  } catch {
    data = null;
  }
  return {
    id: e.id,
    instance: e.instance,
    seq: e.seq,
    at: e.at,
    category: e.category,
    action: e.action,
    outcome: e.outcome,
    severity: e.severity,
    actor: { kind: e.actorKind, name: e.actorName, upn: e.actorUpn, id: e.actorId },
    target: e.target,
    detail: e.detail,
    source: e.source,
    correlationId: e.correlationId,
    request: e.method || e.path ? { method: e.method, path: e.path, status: e.status, ms: e.durationMs, ip: e.ip, userAgent: e.userAgent } : e.ip ? { method: null, path: null, status: null, ms: null, ip: e.ip, userAgent: e.userAgent } : null,
    data,
    prev: e.prev,
    hash: e.hash,
  };
}

const COLUMNS = [
  ["EntryId", "id", () => sql.VarChar(32)],
  ["Instance", "instance", () => sql.NVarChar(120)],
  ["Seq", "seq", () => sql.BigInt],
  ["OccurredAt", "at", () => sql.DateTime2(3)],
  ["Category", "category", () => sql.VarChar(24)],
  ["Action", "action", () => sql.NVarChar(200)],
  ["Outcome", "outcome", () => sql.VarChar(12)],
  ["Severity", "severity", () => sql.VarChar(12)],
  ["ActorKind", "actorKind", () => sql.VarChar(24)],
  ["ActorName", "actorName", () => sql.NVarChar(200)],
  ["ActorUpn", "actorUpn", () => sql.NVarChar(200)],
  ["ActorId", "actorId", () => sql.NVarChar(100)],
  ["Target", "target", () => sql.NVarChar(300)],
  ["Detail", "detail", () => sql.NVarChar(1000)],
  ["Source", "source", () => sql.NVarChar(60)],
  ["CorrelationId", "correlationId", () => sql.NVarChar(80)],
  ["Method", "method", () => sql.VarChar(10)],
  ["Path", "path", () => sql.NVarChar(300)],
  ["Status", "status", () => sql.Int],
  ["DurationMs", "durationMs", () => sql.Int],
  ["Ip", "ip", () => sql.VarChar(64)],
  ["UserAgent", "userAgent", () => sql.NVarChar(300)],
  ["Data", "data", () => sql.NVarChar(sql.MAX)],
  ["PrevHash", "prev", () => sql.Char(64)],
  ["Hash", "hash", () => sql.Char(64)],
];

// Reports and the audit summary group and filter a period by these columns: its index carries them, so the table isn't read.
const PERIOD_COLUMNS = "Category, Outcome, Severity, ActorKind, ActorName, ActorUpn, Source, Ip, Action, Target";
const index = (name, ddl) => `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'${name}' AND object_id = OBJECT_ID(N'dbo.AuditLog')) ${ddl};`;
export const SCHEMA = [
  `IF OBJECT_ID(N'dbo.AuditLog', N'U') IS NULL CREATE TABLE dbo.AuditLog (
    Id BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_AuditLog PRIMARY KEY CLUSTERED,
    EntryId VARCHAR(32) NOT NULL, Instance NVARCHAR(120) NOT NULL, Seq BIGINT NOT NULL, OccurredAt DATETIME2(3) NOT NULL,
    Category VARCHAR(24) NOT NULL, Action NVARCHAR(200) NOT NULL, Outcome VARCHAR(12) NOT NULL, Severity VARCHAR(12) NOT NULL,
    ActorKind VARCHAR(24) NULL, ActorName NVARCHAR(200) NULL, ActorUpn NVARCHAR(200) NULL, ActorId NVARCHAR(100) NULL,
    Target NVARCHAR(300) NULL, Detail NVARCHAR(1000) NULL, Source NVARCHAR(60) NULL, CorrelationId NVARCHAR(80) NULL,
    Method VARCHAR(10) NULL, Path NVARCHAR(300) NULL, Status INT NULL, DurationMs INT NULL, Ip VARCHAR(64) NULL, UserAgent NVARCHAR(300) NULL,
    Data NVARCHAR(MAX) NULL, PrevHash CHAR(64) NOT NULL, Hash CHAR(64) NOT NULL);`,
  index("UX_AuditLog_EntryId", "CREATE UNIQUE NONCLUSTERED INDEX UX_AuditLog_EntryId ON dbo.AuditLog (EntryId)"),
  index("IX_AuditLog_OccurredAt", `CREATE NONCLUSTERED INDEX IX_AuditLog_OccurredAt ON dbo.AuditLog (OccurredAt) INCLUDE (${PERIOD_COLUMNS})`),
  // A table made by an earlier version: its period index gains the columns above, once. If that fails (rights, space), the
  // index stays as it was and the log is still written.
  `BEGIN TRY
    IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_AuditLog_OccurredAt' AND object_id = OBJECT_ID(N'dbo.AuditLog'))
      AND NOT EXISTS (SELECT 1 FROM sys.indexes i JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
        WHERE i.name = N'IX_AuditLog_OccurredAt' AND i.object_id = OBJECT_ID(N'dbo.AuditLog') AND ic.column_id = COLUMNPROPERTY(i.object_id, N'Target', 'ColumnId'))
      CREATE NONCLUSTERED INDEX IX_AuditLog_OccurredAt ON dbo.AuditLog (OccurredAt) INCLUDE (${PERIOD_COLUMNS}) WITH (DROP_EXISTING = ON);
  END TRY
  BEGIN CATCH
    PRINT 'IX_AuditLog_OccurredAt was kept as it was: ' + ERROR_MESSAGE();
  END CATCH;`,
  index("IX_AuditLog_Category", "CREATE NONCLUSTERED INDEX IX_AuditLog_Category ON dbo.AuditLog (Category, OccurredAt)"),
  index("IX_AuditLog_Chain", "CREATE NONCLUSTERED INDEX IX_AuditLog_Chain ON dbo.AuditLog (Instance, Seq)"),
  index("IX_AuditLog_Correlation", "CREATE NONCLUSTERED INDEX IX_AuditLog_Correlation ON dbo.AuditLog (CorrelationId) WHERE CorrelationId IS NOT NULL"),
].join("\n");

const fromRow = (r) => ({
  id: r.EntryId,
  instance: r.Instance,
  seq: Number(r.Seq),
  at: new Date(r.OccurredAt).toISOString(),
  category: r.Category,
  action: r.Action,
  outcome: r.Outcome,
  severity: r.Severity,
  actorKind: r.ActorKind ?? null,
  actorName: r.ActorName ?? null,
  actorUpn: r.ActorUpn ?? null,
  actorId: r.ActorId ?? null,
  target: r.Target ?? null,
  detail: r.Detail ?? null,
  source: r.Source ?? null,
  correlationId: r.CorrelationId ?? null,
  method: r.Method ?? null,
  path: r.Path ?? null,
  status: r.Status ?? null,
  durationMs: r.DurationMs ?? null,
  ip: r.Ip ?? null,
  userAgent: r.UserAgent ?? null,
  data: r.Data ?? null,
  prev: String(r.PrevHash).trim(),
  hash: String(r.Hash).trim(),
  rowId: r.Id != null ? Number(r.Id) : null,
});

const likeOf = (text) => `%${String(text).replace(/[\\%_[]/g, (c) => `\\${c}`)}%`;
const severityFrom = (min) => (SEVERITY_SET.has(min) ? SEVERITIES.slice(SEVERITIES.indexOf(min)) : null);

/**
 * What aggregate() groups by: its SQL columns, the key of an entry, what an SQL row gives back and how the group is named.
 * "day" and "hour" are the organisation's own days and hours.
 */
const column = (name, field) => ({ sql: name, notNull: name, key: (e) => e[field] ?? null, fromRow: (r) => ({ [field]: r[name] ?? null }) });
const AGGREGATE = {
  category: { ...column("Category", "category"), label: (g) => CATEGORIES.find((c) => c.id === g.key)?.label ?? g.key },
  outcome: column("Outcome", "outcome"),
  severity: column("Severity", "severity"),
  actorKind: column("ActorKind", "actorKind"),
  actor: {
    sql: "ActorKind, ActorName, ActorUpn",
    notNull: "ActorName",
    key: (e) => (e.actorName ? `${e.actorKind ?? ""}|${e.actorName}|${e.actorUpn ?? ""}` : null),
    fromRow: (r) => ({ actorKind: r.ActorKind ?? null, actorName: r.ActorName ?? null, actorUpn: r.ActorUpn ?? null }),
    extra: (e) => ({ kind: e.actorKind ?? null, name: e.actorName, upn: e.actorUpn ?? null }),
    label: (g) => g.name,
  },
  action: column("Action", "action"),
  target: column("Target", "target"),
  source: column("Source", "source"),
  ip: column("Ip", "ip"),
  day: { fromRow: () => ({}) },
  hour: { fromRow: () => ({}) },
};
export const AGGREGATE_BY = Object.keys(AGGREGATE);

/** Reads and checks the filters the API accepts (unknown values are ignored, never an error). */
export function cleanFilters(input = {}) {
  const list = (value, allowed) =>
    String(value ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter((s) => allowed.has(s));
  const date = (value) => {
    const t = Date.parse(String(value ?? ""));
    return Number.isFinite(t) ? new Date(t).toISOString() : null;
  };
  const limit = Math.max(1, Math.min(500, Number.parseInt(input.limit, 10) || 100));
  const exact = [...new Set(list(input.exact, EXACT_SET))];
  // A severity is the least one shown ("medium and above"), or that one alone when it is exact.
  const severities = severityFrom(String(input.severity ?? "")) ?? [];
  return {
    categories: list(input.category ?? input.categories, CATEGORY_IDS),
    outcomes: list(input.outcome ?? input.outcomes, OUTCOME_SET),
    severities: exact.includes("severity") ? severities.slice(0, 1) : severities,
    from: date(input.from),
    to: date(input.to),
    actor: opt(input.actor, 200),
    q: opt(input.q, 120),
    correlationId: opt(input.correlationId, 80),
    actorKinds: list(input.actorKind ?? input.actorKinds, ACTOR_TYPE_SET),
    sources: [...new Set(String(input.source ?? input.sources ?? "").split(",").map((s) => s.trim()).filter((s) => SOURCE.test(s)))].slice(0, 12),
    target: opt(input.target, 300),
    ip: opt(input.ip, 64),
    action: opt(input.action, 200),
    exact,
    before: opt(input.before, 40),
    limit,
  };
}

function matchesFilters(e, f) {
  const exact = new Set(f.exact ?? []);
  const lower = (v) => String(v ?? "").toLowerCase();
  // Text filters contain what is typed (an address starts with it); an exact one is the whole value (case aside).
  const matches = (field, value, wanted) => (exact.has(field) ? lower(value) === lower(wanted) : lower(value).includes(lower(wanted)));
  if (f.categories.length && !f.categories.includes(e.category)) return false;
  if (f.outcomes.length && !f.outcomes.includes(e.outcome)) return false;
  if (f.severities.length && !f.severities.includes(e.severity)) return false;
  if (f.from && e.at < f.from) return false;
  if (f.to && e.at >= f.to) return false;
  if (f.correlationId && e.correlationId !== f.correlationId) return false;
  if (f.actorKinds?.length && !f.actorKinds.includes(e.actorKind)) return false;
  if (f.sources?.length && !f.sources.includes(e.source)) return false;
  if (f.target && !matches("target", e.target, f.target)) return false;
  if (f.ip && (exact.has("ip") ? lower(e.ip) !== lower(f.ip) : !lower(e.ip).startsWith(lower(f.ip)))) return false;
  if (f.action && !matches("action", e.action, f.action)) return false;
  if (f.actor) {
    if (exact.has("actor") ? lower(e.actorName) !== lower(f.actor) && lower(e.actorUpn) !== lower(f.actor) : !lower(`${e.actorName ?? ""} ${e.actorUpn ?? ""}`).includes(lower(f.actor))) return false;
  }
  if (f.q) {
    const q = f.q.toLowerCase();
    if (![e.action, e.target, e.detail, e.actorName, e.actorUpn, e.path, e.correlationId, e.source, e.id].some((v) => v && String(v).toLowerCase().includes(q))) return false;
  }
  return true;
}

/** Checks a run of entries of one instance, in order: each seal, and each link to the entry before. */
export function verifyChain(entries) {
  let checked = 0;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (sealOf(e) !== e.hash) return { ok: false, checked, problem: { kind: "altered", entryId: e.id, at: e.at, seq: e.seq, text: "This entry's contents no longer match its seal: it was changed after it was recorded." } };
    if (i === 0) {
      if (e.seq === 1 && e.prev !== GENESIS) return { ok: false, checked, problem: { kind: "altered", entryId: e.id, at: e.at, seq: e.seq, text: "The first entry of this instance does not start the chain." } };
    } else {
      const before = entries[i - 1];
      if (e.seq !== before.seq + 1) return { ok: false, checked, problem: { kind: "missing", entryId: e.id, at: e.at, seq: e.seq, text: `${e.seq - before.seq - 1} entr${e.seq - before.seq - 1 === 1 ? "y is" : "ies are"} missing before this one (sequence ${before.seq} → ${e.seq}).` } };
      if (e.prev !== before.hash) return { ok: false, checked, problem: { kind: "altered", entryId: e.id, at: e.at, seq: e.seq, text: "This entry does not link to the one before it: an entry was changed or replaced." } };
    }
    checked += 1;
  }
  return { ok: true, checked, problem: null };
}

class AuditLog extends EventEmitter {
  #seq = 0;
  #tip = GENESIS;
  #queue = [];
  #ring = [];
  #all = [];
  #spooled = [];
  #timer = null;
  #flushing = null;
  #retryMs = FLUSH_MS;
  #schemaReady = false;
  #started = false;
  #purgeTimer = null;
  #anchorTimer = null;
  #minute = 0;
  #inMinute = 0;
  #dropped = 0;
  #lastPurge = null;
  #lastVerify = null;
  #statsCache = null;
  #fileAppend = Promise.resolve();
  #mode = null;
  #lastError = null;
  #written = 0;

  get instance() {
    return INSTANCE;
  }

  /** "sql" with a database set up, else "file" (AUDIT_LOG_STORE=file keeps a local copy of the app out of the database). */
  get mode() {
    return (this.#mode ??= process.env.AUDIT_LOG_STORE === "file" ? "file" : sqlConfigured() ? "sql" : "file");
  }

  /**
   * Records an entry: { category, action, outcome, severity, actor, target, detail, source, correlationId, request, data }.
   * `actor` is an identity, an agent ({ kind: "agent", name, key }), a service or a name; inside a request it defaults to
   * the person the request acts as. Returns { id, at }, or null when it could not be recorded. Never throws.
   */
  record(input = {}) {
    try {
      const minute = Math.floor(Date.now() / 60_000);
      if (minute !== this.#minute) {
        const dropped = this.#dropped;
        this.#minute = minute;
        this.#inMinute = 0;
        this.#dropped = 0;
        if (dropped) this.#append({ category: "system", action: "Audit entries not recorded", outcome: "failure", severity: "high", detail: `${dropped} entries were not recorded in a minute that had more than ${PER_MINUTE} (a flood): see the container's log for the requests around then`, source: "audit-log" });
      }
      if (++this.#inMinute > PER_MINUTE) {
        this.#dropped += 1;
        return null;
      }
      return this.#append(input);
    } catch (error) {
      console.error("[audit] an entry could not be recorded:", error.message);
      return null;
    }
  }

  #append(input) {
    const store = auditContext.getStore();
    const actor = actorOf(input.actor ?? store?.actor?.() ?? null);
    const outcome = OUTCOME_SET.has(input.outcome) ? input.outcome : "success";
    const request = input.request ?? null;
    const e = {
      id: newId(),
      instance: INSTANCE,
      seq: ++this.#seq,
      at: new Date().toISOString(),
      category: CATEGORY_IDS.has(input.category) ? input.category : "system",
      action: opt(input.action, 200) ?? "Activity",
      outcome,
      severity: SEVERITY_SET.has(input.severity) ? input.severity : DEFAULT_SEVERITY[outcome],
      actorKind: actor.kind,
      actorName: actor.name,
      actorUpn: actor.upn,
      actorId: actor.id,
      target: opt(input.target, 300),
      detail: opt(input.detail, 1000),
      source: opt(input.source, 60),
      correlationId: opt(input.correlationId ?? store?.correlationId, 80),
      method: opt(request?.method ?? store?.method, 10),
      path: opt(request?.path ?? store?.path, 300),
      status: int(request?.status),
      durationMs: int(request?.ms),
      ip: opt(request?.ip ?? store?.ip, 64),
      userAgent: opt(request?.userAgent ?? store?.userAgent, 300),
      data: dataJson(this.#seq === 1 ? { ...(input.data ?? {}), chainStart: true } : input.data),
      prev: this.#tip,
    };
    e.hash = sealOf(e);
    this.#tip = e.hash;
    this.#ring.push(e);
    if (this.#ring.length > RING) this.#ring.splice(0, this.#ring.length - RING);
    this.#statsCache = null;
    if (this.mode === "file") {
      this.#all.push(e);
      if (this.#all.length > MAX_MEMORY) this.#all.splice(0, this.#all.length - MAX_MEMORY);
    }
    this.#queue.push(e);
    this.#schedule();
    this.#toConsole(e);
    try {
      this.emit("entry", e);
    } catch {
      // a listener's problem is not the log's
    }
    return { id: e.id, at: e.at };
  }

  #toConsole(e) {
    if (IN_TESTS) return;
    let on = true;
    try {
      on = auditSettings.value("consoleStream");
    } catch {
      on = true;
    }
    if (!on) return;
    console.log(`AUDIT ${JSON.stringify({ id: e.id, at: e.at, category: e.category, action: e.action, outcome: e.outcome, severity: e.severity, actor: e.actorName, upn: e.actorUpn, actorKind: e.actorKind, target: e.target, detail: e.detail?.slice(0, 300) ?? null, source: e.source, correlationId: e.correlationId, method: e.method, path: e.path, status: e.status, ip: e.ip, seq: e.seq, hash: e.hash })}`);
  }

  #schedule(ms = FLUSH_MS) {
    if (this.#timer) return;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      this.flush().catch(() => {});
    }, ms);
    this.#timer.unref?.();
  }

  /** Writes what waits: to the database (the spool first, in order), else to the file. */
  flush() {
    if (this.#flushing) return this.#flushing;
    this.#flushing = (async () => {
      try {
        if (this.mode === "file") return await this.#flushToFile();
        await this.#flushToSql();
      } finally {
        this.#flushing = null;
        if (this.#queue.length || this.#spooled.length) this.#schedule(this.#lastError ? this.#retryMs : FLUSH_MS);
      }
    })();
    return this.#flushing;
  }

  async #flushToFile() {
    const batch = this.#queue.splice(0);
    if (!batch.length) return;
    await this.#appendFile(batch);
    this.#written += batch.length;
  }

  #appendFile(entries) {
    const text = entries.map((e) => JSON.stringify(e)).join("\n") + "\n";
    this.#fileAppend = this.#fileAppend.then(async () => {
      try {
        await fsp.mkdir(path.dirname(AUDIT_FILE), { recursive: true });
        await fsp.appendFile(AUDIT_FILE, text, "utf8");
      } catch (error) {
        console.error(`[audit] could not write ${AUDIT_FILE}:`, error.message);
      }
    });
    return this.#fileAppend;
  }

  async #ensureSchema(pool) {
    if (this.#schemaReady) return;
    await pool.request().batch(SCHEMA);
    this.#schemaReady = true;
  }

  async #flushToSql() {
    let pool;
    try {
      pool = await sqlPool();
      await this.#ensureSchema(pool);
    } catch (error) {
      return this.#spool(error);
    }
    // What waited in the spool goes first, in order, skipping what already reached the database.
    if (this.#spooled.length) {
      try {
        const done = await this.#replay(pool, this.#spooled);
        this.#spooled.splice(0, done);
        if (!this.#spooled.length) await this.#truncateSpool();
        this.#lastError = null;
        this.#retryMs = FLUSH_MS;
      } catch (error) {
        return this.#spool(error);
      }
    }
    while (this.#queue.length) {
      const batch = this.#queue.slice(0, BATCH);
      try {
        await this.#insert(pool, batch);
        this.#queue.splice(0, batch.length);
        this.#written += batch.length;
        this.#lastError = null;
        this.#retryMs = FLUSH_MS;
      } catch (error) {
        return this.#spool(error);
      }
    }
  }

  async #insert(pool, batch) {
    const request = pool.request();
    const rows = batch.map((e, i) => {
      for (const [column, key, type] of COLUMNS) request.input(`${column}${i}`, type(), key === "at" ? new Date(e[key]) : e[key]);
      return `(${COLUMNS.map(([column]) => `@${column}${i}`).join(", ")})`;
    });
    await request.query(`INSERT INTO dbo.AuditLog (${COLUMNS.map(([c]) => c).join(", ")}) VALUES ${rows.join(", ")}`);
  }

  /**
   * Spooled entries, in order and in batches; a batch that holds an entry already in the database (a retry after a
   * timeout) goes one entry at a time, skipping that one. Returns how many are done (all of them, or up to a failure).
   */
  async #replay(pool, entries) {
    const duplicate = (error) => [2601, 2627].includes(error?.number ?? error?.originalError?.info?.number);
    let done = 0;
    while (done < entries.length) {
      const batch = entries.slice(done, done + BATCH);
      try {
        await this.#insert(pool, batch);
      } catch (error) {
        if (!duplicate(error)) throw error;
        for (const e of batch) {
          try {
            await this.#insert(pool, [e]);
          } catch (inner) {
            if (!duplicate(inner)) throw inner;
          }
        }
      }
      done += batch.length;
      this.#written += batch.length;
    }
    return done;
  }

  /** The database could not take the entries: they wait in the spool file and are tried again, later each time. */
  async #spool(error) {
    const reason = sqlReason(error);
    if (reason !== this.#lastError) console.error(`[audit] Azure SQL is not taking audit entries (${reason}): they wait in ${AUDIT_FILE} and go to the database once it is back`);
    this.#lastError = reason;
    const batch = this.#queue.splice(0);
    if (batch.length) {
      this.#spooled.push(...batch);
      await this.#appendFile(batch);
    }
    // flush() tries again after this long (and longer each time, up to five minutes), even when nothing new is recorded.
    this.#retryMs = Math.min(RETRY_MAX_MS, Math.max(5_000, this.#retryMs * 2));
  }

  async #truncateSpool() {
    await this.#fileAppend;
    await fsp.writeFile(AUDIT_FILE, "", "utf8").catch(() => {});
  }

  /** Startup: the spool (or the log itself, without a database), the first entry of this instance, upkeep timers. */
  async start() {
    if (this.#started) return;
    this.#started = true;
    const lines = await fsp.readFile(AUDIT_FILE, "utf8").catch(() => "");
    const entries = [];
    for (const line of lines.split("\n")) {
      if (!line.trim()) continue;
      try {
        const e = JSON.parse(line);
        if (e?.id && e?.hash) entries.push(e);
      } catch {
        // a torn last line after a crash
      }
    }
    if (this.mode === "file") {
      this.#all = [...entries.slice(-MAX_MEMORY), ...this.#all.filter((e) => !entries.some((x) => x.id === e.id))];
    } else if (entries.length) {
      this.#spooled.push(...entries);
      console.log(`[audit] ${entries.length} audit entr${entries.length === 1 ? "y waits" : "ies wait"} in the spool: on the way to Azure SQL`);
    }
    this.record({ category: "system", action: "Audit log started", detail: `${this.mode === "sql" ? "Azure SQL Database (dbo.AuditLog)" : `the file ${path.basename(AUDIT_FILE)} (no database set up)`} · instance ${INSTANCE}`, source: "audit-log", data: { instance: INSTANCE, store: this.mode, revision: process.env.CONTAINER_APP_REVISION ?? null } });
    await this.flush().catch(() => {});
    this.#purgeTimer = setInterval(() => this.purge().catch((error) => console.error("[audit] retention:", error.message)), DAY);
    this.#purgeTimer.unref?.();
    setTimeout(() => this.purge().catch((error) => console.error("[audit] retention:", error.message)), 5 * 60_000).unref?.();
    // The chain's latest seal, outside the database: Log Analytics keeps it, so a truncated log shows.
    this.#anchorTimer = setInterval(() => {
      if (!IN_TESTS && this.#seq) console.log(`AUDIT-ANCHOR ${JSON.stringify({ instance: INSTANCE, seq: this.#seq, hash: this.#tip, at: new Date().toISOString() })}`);
    }, 60 * 60_000);
    this.#anchorTimer.unref?.();
  }

  /** A clean stop: the stop is recorded and everything waiting is written (at most a few seconds). */
  async stop(reason = "The platform is stopping") {
    clearInterval(this.#purgeTimer);
    clearInterval(this.#anchorTimer);
    this.record({ category: "system", action: "Platform stopping", detail: reason, source: "audit-log" });
    if (!IN_TESTS) console.log(`AUDIT-ANCHOR ${JSON.stringify({ instance: INSTANCE, seq: this.#seq, hash: this.#tip, at: new Date().toISOString(), final: true })}`);
    await Promise.race([this.flush(), new Promise((resolve) => setTimeout(resolve, 4_000).unref?.())]).catch(() => {});
  }

  /** Where the log stands: its store, the database, what waits, the retention, this instance's chain. */
  async status() {
    const out = {
      store: this.mode,
      file: path.basename(AUDIT_FILE),
      sql: sqlStatus(),
      table: this.mode === "sql" ? "dbo.AuditLog" : null,
      instance: INSTANCE,
      chain: { seq: this.#seq, hash: this.#tip },
      pending: this.#queue.length + this.#spooled.length,
      written: this.#written,
      error: this.#lastError,
      retentionDays: auditSettings.value("retentionDays"),
      settings: auditSettings.get(),
      lastPurge: this.#lastPurge,
      lastVerify: this.#lastVerify,
      total: null,
      oldest: null,
    };
    try {
      if (this.mode === "sql") {
        const pool = await sqlPool();
        await this.#ensureSchema(pool);
        const r = await pool.request().query("SELECT COUNT_BIG(*) AS N, MIN(OccurredAt) AS Oldest FROM dbo.AuditLog");
        out.total = Number(r.recordset[0].N);
        out.oldest = r.recordset[0].Oldest ? new Date(r.recordset[0].Oldest).toISOString() : null;
      } else {
        out.total = this.#all.length;
        out.oldest = this.#all[0]?.at ?? null;
      }
    } catch (error) {
      out.error = sqlReason(error);
    }
    return out;
  }

  /** Entries that are recorded but not in the database yet (the newest first), for a first page. */
  #pending(f) {
    if (this.mode === "file") return [];
    return [...this.#spooled, ...this.#queue].filter((e) => matchesFilters(e, f)).reverse();
  }

  /** The newest entries first that match the filters (cleanFilters), a page at a time: { items, next }. */
  async query(input = {}) {
    const f = input.categories && Array.isArray(input.categories) ? input : cleanFilters(input);
    if (this.mode === "file") {
      const start = f.before ? Number.parseInt(f.before, 10) : this.#all.length;
      const items = [];
      let i = Math.min(Number.isFinite(start) ? start : this.#all.length, this.#all.length) - 1;
      for (; i >= 0 && items.length <= f.limit; i--) if (matchesFilters(this.#all[i], f)) items.push({ e: this.#all[i], i });
      const page = items.slice(0, f.limit);
      return { items: page.map(({ e }) => entryView(e)), next: items.length > f.limit ? String(page.at(-1).i) : null, store: "file" };
    }
    let rows;
    try {
      const pool = await sqlPool();
      await this.#ensureSchema(pool);
      const r = pool.request();
      const where = this.#where(r, f);
      if (f.before && /^\d{1,19}$/.test(f.before)) {
        r.input("before", sql.BigInt, f.before);
        where.push("Id < @before");
      }
      r.input("top", sql.Int, f.limit + 1);
      const result = await r.query(`SELECT TOP (@top) * FROM dbo.AuditLog ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY Id DESC`);
      rows = result.recordset.map(fromRow);
    } catch (error) {
      // The database cannot be read right now: what this instance recorded lately, and why the rest is not shown.
      const recent = [...this.#ring].reverse().filter((e) => matchesFilters(e, f)).slice(0, f.limit);
      return { items: recent.map(entryView), next: null, store: "sql", degraded: sqlReason(error) };
    }
    const page = rows.slice(0, f.limit);
    const pending = f.before ? [] : this.#pending(f);
    return { items: [...pending, ...page].slice(0, f.limit).map(entryView), next: rows.length > f.limit ? String(page.at(-1).rowId) : null, store: "sql", pending: pending.length };
  }

  #where(r, f) {
    const where = [];
    const list = (name, values, type) => {
      if (!values.length) return;
      where.push(`${name} IN (${values.map((v, i) => (r.input(`${name}${i}`, type(), v), `@${name}${i}`)).join(", ")})`);
    };
    list("Category", f.categories, () => sql.VarChar(24));
    list("Outcome", f.outcomes, () => sql.VarChar(12));
    list("Severity", f.severities, () => sql.VarChar(12));
    if (f.from) {
      r.input("from", sql.DateTime2(3), new Date(f.from));
      where.push("OccurredAt >= @from");
    }
    if (f.to) {
      r.input("to", sql.DateTime2(3), new Date(f.to));
      where.push("OccurredAt < @to");
    }
    if (f.correlationId) {
      r.input("corr", sql.NVarChar(80), f.correlationId);
      where.push("CorrelationId = @corr");
    }
    list("ActorKind", f.actorKinds ?? [], () => sql.VarChar(24));
    list("Source", f.sources ?? [], () => sql.NVarChar(60));
    // The database's collation ignores case, as the file store does: "=" for an exact filter, LIKE otherwise.
    const exact = new Set(f.exact ?? []);
    if (f.target) {
      r.input("target", sql.NVarChar(700), exact.has("target") ? f.target : likeOf(f.target));
      where.push(exact.has("target") ? "Target = @target" : "Target LIKE @target ESCAPE '\\'");
    }
    if (f.ip) {
      r.input("ip", sql.VarChar(140), exact.has("ip") ? f.ip : `${String(f.ip).replace(/[\\%_[]/g, (c) => `\\${c}`)}%`);
      where.push(exact.has("ip") ? "Ip = @ip" : "Ip LIKE @ip ESCAPE '\\'");
    }
    if (f.action) {
      r.input("action", sql.NVarChar(500), exact.has("action") ? f.action : likeOf(f.action));
      where.push(exact.has("action") ? "Action = @action" : "Action LIKE @action ESCAPE '\\'");
    }
    if (f.actor) {
      r.input("actor", sql.NVarChar(500), exact.has("actor") ? f.actor : likeOf(f.actor));
      where.push(exact.has("actor") ? "(ActorName = @actor OR ActorUpn = @actor)" : "(ActorName LIKE @actor ESCAPE '\\' OR ActorUpn LIKE @actor ESCAPE '\\')");
    }
    if (f.q) {
      r.input("q", sql.NVarChar(260), likeOf(f.q));
      where.push(`(${["Action", "Target", "Detail", "ActorName", "ActorUpn", "Path", "CorrelationId", "Source", "EntryId"].map((c) => `${c} LIKE @q ESCAPE '\\'`).join(" OR ")})`);
    }
    return where;
  }

  /**
   * Counts of the entries that match the filters (cleanFilters), grouped `by` one of AGGREGATE_BY: the busiest first, or
   * in time order for "day" and "hour" (the organisation's own days and hours, `timeZone`, every slot from `from` to `to`).
   * { by, total, rows: [{ key, label, count, failures, denied, first, last, kind?, upn? }], more, store, degraded? }.
   */
  async aggregate(input = {}, by = "actor", { top = 50, timeZone = "UTC" } = {}) {
    const group = AGGREGATE[by];
    if (!group) throw Object.assign(new Error(`Group by one of: ${AGGREGATE_BY.join(", ")}`), { status: 400 });
    const f = input.categories && Array.isArray(input.categories) ? input : cleanFilters(input);
    const timed = by === "day" || by === "hour";
    const cap = timed ? 2_000 : Math.max(1, Math.min(200, Number.parseInt(top, 10) || 50));
    const off = zoneOffsetMinutes(timeZone);
    const step = by === "hour" ? 3_600_000 : DAY;
    const slot = (iso) => new Date(Math.floor((Date.parse(iso) + off * 60_000) / step) * step - off * 60_000).toISOString();
    const keyOf = (e) => (timed ? slot(e.at) : group.key(e));
    const groups = new Map();
    let total = 0;
    const fold = (e) => {
      const key = keyOf(e);
      total += 1;
      if (key == null) return;
      const g = groups.get(key) ?? { key, count: 0, failures: 0, denied: 0, first: e.at, last: e.at, ...(group.extra?.(e) ?? {}) };
      g.count += 1;
      if (e.outcome === "failure") g.failures += 1;
      if (e.outcome === "denied") g.denied += 1;
      if (e.at < g.first) g.first = e.at;
      if (e.at > g.last) g.last = e.at;
      groups.set(key, g);
    };
    let degraded = null;
    if (this.mode === "file") {
      for (const e of this.#all) if (matchesFilters(e, f)) fold(e);
    } else {
      try {
        const pool = await sqlPool();
        await this.#ensureSchema(pool);
        const r = pool.request();
        const where = this.#where(r, f);
        // The total counts every entry that matches; the groups leave out entries without the grouped value.
        const base = where.length ? `WHERE ${where.join(" AND ")}` : "";
        const grouped = group.notNull ? [...where, `${group.notNull} IS NOT NULL`] : where;
        r.input("top", sql.Int, cap + 1);
        r.input("off", sql.Int, off);
        const unit = by === "hour" ? "hour" : "day";
        const columns = timed ? `DATEADD(minute, -@off, DATEADD(${unit}, DATEDIFF(${unit}, 0, DATEADD(minute, @off, OccurredAt)), 0))` : group.sql;
        const select = timed ? `${columns} AS Slot` : columns;
        const clause = grouped.length ? `WHERE ${grouped.join(" AND ")}` : "";
        const result = await r.query(`SELECT TOP (@top) ${select}, COUNT_BIG(*) AS N, SUM(CASE WHEN Outcome = 'failure' THEN 1 ELSE 0 END) AS F, SUM(CASE WHEN Outcome = 'denied' THEN 1 ELSE 0 END) AS D, MIN(OccurredAt) AS FirstAt, MAX(OccurredAt) AS LastAt FROM dbo.AuditLog ${clause} GROUP BY ${columns} ORDER BY ${timed ? columns : "N DESC"};
          SELECT COUNT_BIG(*) AS N FROM dbo.AuditLog ${base};`);
        for (const row of result.recordsets[0]) {
          const e = group.fromRow(row);
          const key = timed ? new Date(row.Slot).toISOString() : group.key(e);
          if (key == null) continue;
          groups.set(key, { key, count: Number(row.N), failures: Number(row.F), denied: Number(row.D), first: new Date(row.FirstAt).toISOString(), last: new Date(row.LastAt).toISOString(), ...(group.extra?.(e) ?? {}) });
        }
        total = Number(result.recordsets[1][0]?.N ?? 0);
        // What this instance recorded and has not written yet counts too.
        const pending = this.#pending(f);
        for (const e of pending) fold(e);
      } catch (error) {
        // The database cannot be read right now: what this instance recorded lately, and why the rest is not counted.
        degraded = sqlReason(error);
        groups.clear();
        total = 0;
        for (const e of this.#ring) if (matchesFilters(e, f)) fold(e);
      }
    }
    let rows = [...groups.values()];
    if (timed) {
      // Every slot of the period, the empty ones too, so a chart's time runs evenly.
      const start = f.from ? Date.parse(slot(f.from)) : rows.length ? Math.min(...rows.map((g) => Date.parse(g.key))) : null;
      const end = f.to ? Date.parse(f.to) : Date.now();
      if (start != null && (end - start) / step <= cap) {
        for (let s = start; s < end; s += step) {
          const key = new Date(s).toISOString();
          if (!groups.has(key)) groups.set(key, { key, count: 0, failures: 0, denied: 0, first: null, last: null });
        }
        rows = [...groups.values()];
      }
      rows.sort((a, b) => a.key.localeCompare(b.key));
    } else rows.sort((a, b) => b.count - a.count || String(a.key).localeCompare(String(b.key)));
    const more = !timed && rows.length > cap;
    return { by, total, rows: rows.slice(0, cap).map((g) => ({ ...g, label: group.label ? group.label(g) : g.key })), more, store: this.mode, ...(degraded ? { degraded } : {}) };
  }

  /**
   * Counts for a period ("24h", "7d", "30d"): by category and outcome, over time, the busiest people and agents. Hours and
   * days are the organisation's own (`timeZone`; its offset now, which is exact for zones without daylight saving).
   */
  async stats(range = "24h", timeZone = "UTC") {
    const hours = { "1h": 1, "24h": 24, "7d": 168, "30d": 720, "90d": 2160 }[range] ?? 24;
    const off = zoneOffsetMinutes(timeZone);
    const key = `${range}|${off}`;
    if (this.#statsCache?.key === key && Date.now() - this.#statsCache.at < 15_000) return this.#statsCache.value;
    const from = new Date(Date.now() - hours * 3_600_000);
    const bucket = hours <= 48 ? "hour" : "day";
    const byCategory = Object.fromEntries(CATEGORIES.map((c) => [c.id, { total: 0, success: 0, failure: 0, denied: 0, info: 0 }]));
    const series = new Map();
    const actors = new Map();
    let total = 0;
    const add = (category, outcome, n) => {
      const c = byCategory[category] ?? (byCategory[category] = { total: 0, success: 0, failure: 0, denied: 0, info: 0 });
      c.total += n;
      c[outcome] = (c[outcome] ?? 0) + n;
      total += n;
    };
    const step = bucket === "hour" ? 3_600_000 : DAY;
    const slot = (iso) => new Date(Math.floor((Date.parse(iso) + off * 60_000) / step) * step - off * 60_000).toISOString();
    if (this.mode === "file") {
      const since = from.toISOString();
      for (let i = this.#all.length - 1; i >= 0; i--) {
        const e = this.#all[i];
        if (e.at < since) break;
        add(e.category, e.outcome, 1);
        const s = series.get(slot(e.at)) ?? { total: 0, bad: 0 };
        s.total += 1;
        if (e.outcome === "failure" || e.outcome === "denied") s.bad += 1;
        series.set(slot(e.at), s);
        if (e.actorName && e.actorKind !== "system") {
          const k = `${e.actorKind}|${e.actorName}`;
          actors.set(k, (actors.get(k) ?? 0) + 1);
        }
      }
    } else {
      const pool = await sqlPool();
      await this.#ensureSchema(pool);
      const r = pool.request();
      r.input("from", sql.DateTime2(3), from);
      r.input("off", sql.Int, off);
      const unit = bucket === "hour" ? "hour" : "day";
      const slotSql = `DATEADD(minute, -@off, DATEADD(${unit}, DATEDIFF(${unit}, 0, DATEADD(minute, @off, OccurredAt)), 0))`;
      const result = await r.query(`SELECT Category, Outcome, COUNT_BIG(*) AS N FROM dbo.AuditLog WHERE OccurredAt >= @from GROUP BY Category, Outcome;
        SELECT ${slotSql} AS Slot, COUNT_BIG(*) AS N, SUM(CASE WHEN Outcome IN ('failure', 'denied') THEN 1 ELSE 0 END) AS Bad FROM dbo.AuditLog WHERE OccurredAt >= @from GROUP BY ${slotSql};
        SELECT TOP 8 ActorKind, ActorName, COUNT_BIG(*) AS N FROM dbo.AuditLog WHERE OccurredAt >= @from AND ActorName IS NOT NULL AND ActorKind <> 'system' GROUP BY ActorKind, ActorName ORDER BY N DESC;`);
      for (const row of result.recordsets[0]) add(row.Category, row.Outcome, Number(row.N));
      for (const row of result.recordsets[1]) series.set(new Date(row.Slot).toISOString(), { total: Number(row.N), bad: Number(row.Bad) });
      for (const row of result.recordsets[2]) actors.set(`${row.ActorKind}|${row.ActorName}`, Number(row.N));
      for (const e of [...this.#spooled, ...this.#queue]) if (e.at >= from.toISOString()) add(e.category, e.outcome, 1);
    }
    const slots = [];
    const first = new Date(slot(from.toISOString())).getTime();
    for (let t = first; t <= Date.now(); t += step) {
      const iso = new Date(t).toISOString();
      slots.push({ at: iso, ...(series.get(iso) ?? { total: 0, bad: 0 }) });
    }
    const value = {
      range,
      from: from.toISOString(),
      bucket,
      timeZone,
      total,
      byCategory,
      series: slots,
      denied: Object.values(byCategory).reduce((n, c) => n + (c.denied ?? 0), 0),
      failures: Object.values(byCategory).reduce((n, c) => n + (c.failure ?? 0), 0),
      topActors: [...actors.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([k, n]) => {
          const [kind, ...name] = k.split("|");
          return { kind, name: name.join("|"), count: n };
        }),
    };
    this.#statsCache = { key, at: Date.now(), value };
    return value;
  }

  /** Checks every seal and link in a period, per instance of the app: { ok, checked, chains }. */
  async verify({ from = null, to = null, identity = null } = {}) {
    const f = cleanFilters({ from, to, limit: 1 });
    const fromIso = f.from ?? new Date(Date.now() - 7 * DAY).toISOString();
    const toIso = f.to ?? new Date(Date.now() + 60_000).toISOString();
    let entries;
    let capped = false;
    const LIMIT = 100_000;
    if (this.mode === "file") {
      entries = this.#all.filter((e) => e.at >= fromIso && e.at < toIso);
    } else {
      await this.flush().catch(() => {});
      const pool = await sqlPool();
      await this.#ensureSchema(pool);
      const r = pool.request();
      r.input("from", sql.DateTime2(3), new Date(fromIso));
      r.input("to", sql.DateTime2(3), new Date(toIso));
      r.input("top", sql.Int, LIMIT + 1);
      const result = await r.query("SELECT TOP (@top) * FROM dbo.AuditLog WHERE OccurredAt >= @from AND OccurredAt < @to ORDER BY Instance, Seq");
      entries = result.recordset.map(fromRow);
      capped = entries.length > LIMIT;
      if (capped) entries.length = LIMIT;
    }
    const byInstance = new Map();
    for (const e of entries) byInstance.set(e.instance, [...(byInstance.get(e.instance) ?? []), e]);
    const chains = [...byInstance.entries()].map(([instance, list]) => {
      list.sort((a, b) => a.seq - b.seq);
      const result = verifyChain(list);
      return { instance, entries: list.length, first: list[0].at, last: list.at(-1).at, ok: result.ok, problem: result.problem };
    });
    const ok = chains.every((c) => c.ok);
    const checked = chains.reduce((n, c) => n + c.entries, 0);
    this.#lastVerify = { at: new Date().toISOString(), ok, checked, from: fromIso, to: toIso };
    this.record({ category: "system", action: ok ? "Verified the audit log's integrity" : "The audit log's integrity check found a problem", outcome: ok ? "success" : "failure", severity: ok ? "info" : "critical", actor: identity, detail: `${checked} entries in ${chains.length} chain${chains.length === 1 ? "" : "s"} from ${fromIso.slice(0, 16)} to ${toIso.slice(0, 16)}${ok ? ": every seal and link checks out" : `: ${chains.find((c) => !c.ok)?.problem?.text ?? ""}`}`, source: "audit-log" });
    return { ok, checked, capped, from: fromIso, to: toIso, chains, verifiedAt: this.#lastVerify.at };
  }

  /** Removes entries older than the retention; the removal is itself an entry. */
  async purge(identity = null) {
    const days = auditSettings.value("retentionDays");
    const cutoff = new Date(Date.now() - days * DAY);
    let removed = 0;
    if (this.mode === "file") {
      const keep = this.#all.filter((e) => e.at >= cutoff.toISOString());
      removed = this.#all.length - keep.length;
      if (removed) {
        this.#all = keep;
        await this.#fileAppend;
        const text = keep.map((e) => JSON.stringify(e)).join("\n");
        const temp = `${AUDIT_FILE}.tmp`;
        await fsp.writeFile(temp, text ? `${text}\n` : "", "utf8");
        await fsp.rename(temp, AUDIT_FILE);
      }
    } else {
      const pool = await sqlPool();
      await this.#ensureSchema(pool);
      for (let i = 0; i < 200; i++) {
        const r = pool.request();
        r.input("cutoff", sql.DateTime2(3), cutoff);
        const result = await r.query("DELETE TOP (5000) FROM dbo.AuditLog WHERE OccurredAt < @cutoff");
        const n = result.rowsAffected?.[0] ?? 0;
        removed += n;
        if (n < 5000) break;
      }
    }
    this.#lastPurge = { at: new Date().toISOString(), removed, cutoff: cutoff.toISOString(), days };
    if (removed) this.record({ category: "system", action: "Removed old audit entries", actor: identity, detail: `${removed} entries older than ${days} days (before ${cutoff.toISOString().slice(0, 10)}), as Admin › Audit & logging keeps them`, source: "audit-log", data: { removed, days } });
    return this.#lastPurge;
  }

  /** The newest entries recorded by this instance (a live feed; the database has them all). */
  recent(limit = 50) {
    return this.#ring.slice(-Math.max(1, Math.min(RING, limit))).reverse().map(entryView);
  }

  /** Everything that matches, oldest first, for an export (at most `max`). */
  async *rows(input = {}, max = 50_000) {
    let next = null;
    let count = 0;
    const base = cleanFilters({ ...input, limit: 500 });
    do {
      const page = await this.query({ ...base, before: next });
      for (const item of page.items) {
        if (count++ >= max) return;
        yield item;
      }
      next = page.next;
    } while (next);
  }

  /** For the tests: everything in memory, forgotten. */
  resetForTests() {
    this.#queue = [];
    this.#ring = [];
    this.#all = [];
    this.#spooled = [];
    this.#seq = 0;
    this.#tip = GENESIS;
    this.#mode = null;
    this.#statsCache = null;
    try {
      fs.writeFileSync(AUDIT_FILE, "");
    } catch {
      // no file yet
    }
  }
}

export const auditLog = new AuditLog();

/** Records an entry in the audit log (see AuditLog.record); never throws. */
export const audit = (input) => auditLog.record(input);
