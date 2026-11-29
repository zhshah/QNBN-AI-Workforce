import { cloudHealth } from "./cloud-health.js";
import { config } from "./config.js";
import { isDemoTenant } from "./demo-tenant.js";
import { fabric, fabricLinks, kqlErrorText } from "./fabric.js";
import { HOTEL_UTC_OFFSET_H, TABLES, TIMELINE } from "./fabric-schema.js";
import { capped, limits, readOnlyProblem } from "./kql-guard.js";

/**
 * The Fabric tab's workspace, data explorer and real-time pages: what is in the Eventhouse (tables, rows, last ingestion,
 * events per minute), each table's schema and sample rows, the latest rows streaming in, and a read-only KQL editor.
 * Every query here is fixed except the editor's, which passes server/kql-guard.js first.
 */

const FUNCTION_OF = Object.fromEntries(Object.entries(TIMELINE).map(([fn, table]) => [table, fn]));
const EDITOR_ROWS = 2_000;
// Tables streamed often enough to drown the feed: shown as counts only.
const NOISY = new Set(["Telemetry", "PlantState", "FleetHealth"]);
// The demo's capacity as deployed, until Azure reports it (the app may read it); a customer's deployment shows what Azure
// reports, or nothing.
const DEMO_CAPACITY = { name: "fabconciergeapp", sku: "F4", region: "Sweden Central" };
const REGIONS = { swedencentral: "Sweden Central", uaenorth: "UAE North", westeurope: "West Europe", northeurope: "North Europe", eastus: "East US", eastus2: "East US 2", qatarcentral: "Qatar Central" };

const unavailable = () => Object.assign(new Error("Microsoft Fabric is not connected to this app"), { status: 503 });

/** One value per key, fresh for `ttlMs`; concurrent callers share the load; the last good value survives a failure. */
function cached(ttlMs, load) {
  const entries = new Map();
  return (key = "") => {
    const entry = entries.get(key);
    if (entry?.value && Date.now() - entry.at < ttlMs) return Promise.resolve(entry.value);
    if (entry?.pending) return entry.pending;
    const pending = load(key).then(
      (value) => {
        entries.set(key, { value, at: Date.now() });
        return value;
      },
      (error) => {
        entries.set(key, { ...entry, pending: null });
        if (entry?.value) return { ...entry.value, stale: true };
        throw error;
      },
    );
    entries.set(key, { ...entry, pending });
    return pending;
  };
}

const known = () => Object.keys(TABLES).filter((t) => fabric.has(t));

const tableCounts = cached(45_000, async () => {
  const names = known();
  if (!names.length) return { at: new Date().toISOString(), tables: [] };
  const rows = await fabric.query(
    `union withsource=T ${names.join(", ")} | summarize Rows = count(), Live = countif(Source == "live"), History = countif(Source in ("history", "registry")), LastIngest = max(ingestion_time()), LastHour = countif(Source == "live" and ingestion_time() > ago(1h)) by T`,
    { timeoutMs: 25_000, properties: limits({ timeoutSec: 25 }) },
  );
  const byName = Object.fromEntries(rows.map((r) => [r.T, r]));
  return { at: new Date().toISOString(), tables: names.map((name) => ({ name, rows: byName[name]?.Rows ?? 0, live: byName[name]?.Live ?? 0, history: byName[name]?.History ?? 0, lastIngest: byName[name]?.LastIngest ?? null, lastHour: byName[name]?.LastHour ?? 0 })) };
});

// Live rows only: a history backfill (thousands of rows in a minute) is not the hotel's traffic.
const perMinute = cached(20_000, async () => {
  const names = known();
  if (!names.length) return [];
  return fabric.query(`union ${names.join(", ")} | where Source == "live" and ingestion_time() > ago(30m) | summarize Rows = count() by Minute = bin(ingestion_time(), 1m) | order by Minute asc`, { timeoutMs: 20_000, properties: limits({ timeoutSec: 20 }) });
});

/** The OneLake availability policy per table (best effort: viewers may not read policies). */
const oneLake = cached(10 * 60_000, async () => {
  try {
    const rows = await fabric.mgmt(`.show table * policy mirroring`, { timeoutMs: 15_000 });
    const enabled = rows.filter((r) => /"IsEnabled"\s*:\s*true/i.test(String(r.Policy ?? ""))).map((r) => String(r.EntityName ?? "").replace(/^\[.*\]\.\[(.*)\]$/, "$1"));
    return { known: true, tables: enabled };
  } catch {
    return { known: false, tables: [] };
  }
});

const spark = (rows) => {
  const end = Math.floor(Date.now() / 60_000) * 60_000;
  const byMinute = new Map(rows.map((r) => [Date.parse(r.Minute), r.Rows]));
  return Array.from({ length: 30 }, (_, i) => {
    const at = end - (29 - i) * 60_000;
    return { at: new Date(at).toISOString(), rows: byMinute.get(at) ?? 0 };
  });
};

/** The workspace page: the items, every table's rows and last ingestion, events per minute, capacity and links. */
export async function workspace() {
  const links = fabricLinks();
  const azure = cloudHealth.resource("fabric");
  const demo = isDemoTenant();
  const fallback = demo ? DEMO_CAPACITY : null;
  const capacity = azure
    ? { name: azure.name ?? fallback?.name ?? null, sku: azure.plan ?? fallback?.sku ?? null, region: REGIONS[azure.location] ?? azure.location ?? fallback?.region ?? null, state: azure.state?.label ?? null, running: azure.state?.ok ?? null }
    : fallback && { ...fallback, state: null, running: null };
  const base = {
    enabled: fabric.enabled,
    workspace: { id: config.fabric.workspaceId || null, name: config.fabric.workspaceName || (demo ? "Al Thuraya · Hotel Ops" : null) },
    database: fabric.database || null,
    links,
    capacity: capacity || null,
    stream: fabric.stats,
  };
  if (!fabric.enabled) return base;
  const [counts, minutes, lake] = await Promise.all([tableCounts(), perMinute().catch(() => []), oneLake()]);
  const tables = counts.tables.map((t) => ({ ...t, doc: TABLES[t.name]?.doc ?? "", fn: FUNCTION_OF[t.name] ?? null, columns: TABLES[t.name]?.columns.length ?? 0, oneLake: lake.known ? lake.tables.includes(t.name) : null, streamedToday: fabric.stats.today.byTable[t.name] ?? 0 }));
  const series = spark(minutes);
  return {
    ...base,
    at: counts.at,
    stale: Boolean(counts.stale),
    oneLake: { known: lake.known, tables: lake.tables.length },
    totals: { tables: tables.length, rows: tables.reduce((s, t) => s + t.rows, 0), live: tables.reduce((s, t) => s + t.live, 0), history: tables.reduce((s, t) => s + t.history, 0), lastHour: tables.reduce((s, t) => s + t.lastHour, 0) },
    perMinute: series,
    nowPerMinute: series.slice(-5).reduce((s, x) => s + x.rows, 0) / 5,
    tables,
    functions: Object.keys(TIMELINE).filter((fn) => fabric.has(TIMELINE[fn])),
  };
}

/** The data explorer's list: every table the Eventhouse has (columns, timeline function, rows) and the functions. */
export async function tables() {
  if (!fabric.enabled) throw unavailable();
  const counts = await tableCounts();
  return {
    at: counts.at,
    database: fabric.database,
    tables: counts.tables.map((t) => ({ ...t, doc: TABLES[t.name]?.doc ?? "", time: TABLES[t.name]?.time ?? "Timestamp", fn: FUNCTION_OF[t.name] ?? null, columns: (TABLES[t.name]?.columns ?? []).map(([column, type]) => ({ name: column, type, present: fabric.hasColumn(t.name, column) !== false })) })),
    functions: Object.entries(TIMELINE)
      .filter(([, table]) => fabric.has(table))
      .map(([fn, table]) => ({ name: fn, table, doc: TABLES[table].doc })),
  };
}

const sample = cached(60_000, async (name) => {
  const fn = FUNCTION_OF[name];
  const time = TABLES[name].time;
  const source = fn ? `${fn}()` : name;
  const kql = {
    sample: `${source}\n| top 25 by ${time} desc`,
    daily: `${source}\n| where ${time} >= HotelDayStart() - 30d\n| summarize Rows = count() by Day = startofday(${time} + ${HOTEL_UTC_OFFSET_H}h)\n| order by Day asc`,
  };
  const [rows, daily] = await Promise.all([fabric.table(kql.sample, { timeoutMs: 20_000, properties: limits() }), fabric.query(kql.daily, { timeoutMs: 20_000, properties: limits() })]);
  return { at: new Date().toISOString(), kql, columns: rows.columns, rows: rows.rows, daily };
});

/** One table: its columns (as the app writes them), its timeline function, sample rows and the last 30 days' row counts. */
export async function tableDetail(name) {
  if (!TABLES[name]) throw Object.assign(new Error("No such table"), { status: 404 });
  if (!fabric.enabled) throw unavailable();
  if (!fabric.has(name)) throw Object.assign(new Error(`${name} is not in ${fabric.database} yet (scripts/fabric-setup.js creates it)`), { status: 404 });
  const t = TABLES[name];
  return { name, doc: t.doc, time: t.time, fn: FUNCTION_OF[name] ?? null, columns: t.columns.map(([column, type]) => ({ name: column, type, present: fabric.hasColumn(name, column) !== false })), ...(await sample(name)) };
}

const BUSINESS = ["MissionEvents", "Missions", "Conversations", "Messages", "Bookings", "Decisions", "IntegrationEvents", "ValueEvents", "Detections", "CheckIns", "FolioPostings", "Procurement", "GuestFeedback", "Housekeeping", "Workforce", "AiUsage"];

/** What is streaming in now: the latest rows of the business tables, the plant's counts and rows per minute. */
export const realtime = cached(8_000, async () => {
  if (!fabric.enabled) throw unavailable();
  const tables = BUSINESS.filter((t) => fabric.has(t));
  const noisy = [...NOISY].filter((t) => fabric.has(t));
  const [latest, plant, minutes] = await Promise.all([
    tables.length ? fabric.query(`union withsource=T ${tables.join(", ")}\n| where Source == "live" and ingestion_time() > ago(24h)\n| top 60 by ingestion_time() desc\n| project T, At = ingestion_time(), Row = pack_all()`, { timeoutMs: 20_000, properties: limits() }) : [],
    noisy.length ? fabric.query(`union withsource=T ${noisy.join(", ")}\n| where ingestion_time() > ago(15m)\n| summarize Rows = count(), Last = max(ingestion_time()) by T`, { timeoutMs: 20_000, properties: limits() }) : [],
    perMinute(),
  ]);
  const series = spark(minutes);
  return {
    at: new Date().toISOString(),
    database: fabric.database,
    latest: latest.map((r) => {
      const { Source: _source, ...row } = typeof r.Row === "string" ? JSON.parse(r.Row) : (r.Row ?? {});
      return { table: r.T, at: r.At, row };
    }),
    plant,
    perMinute: series,
    nowPerMinute: series.slice(-5).reduce((s, x) => s + x.rows, 0) / 5,
    stream: fabric.stats,
  };
});

/** The KQL editor: one read-only query, at most 2,000 rows, 30 seconds. */
export async function runQuery(kql) {
  if (!fabric.enabled) throw unavailable();
  const problem = readOnlyProblem(kql);
  if (problem) throw Object.assign(new Error(problem), { status: 400 });
  const started = Date.now();
  try {
    const result = await fabric.table(capped(kql, EDITOR_ROWS + 1), { timeoutMs: 35_000, properties: limits({ timeoutSec: 30, maxRecords: EDITOR_ROWS + 1 }) });
    return { columns: result.columns, rows: result.rows.slice(0, EDITOR_ROWS), truncated: result.rows.length > EDITOR_ROWS, maxRows: EDITOR_ROWS, ms: Date.now() - started, database: fabric.database };
  } catch (error) {
    throw Object.assign(new Error(`The Eventhouse could not run the query: ${kqlErrorText(error)}`), { status: 422 });
  }
}
