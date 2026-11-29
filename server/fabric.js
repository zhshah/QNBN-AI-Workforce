import { gzipSync } from "node:zlib";
import { config } from "./config.js";
import { getToken, signInExpired } from "./azure.js";
import { csvLine, schemaOf } from "./fabric-schema.js";

/**
 * Microsoft Fabric Real-Time Intelligence: the app streams its operational data into the Eventhouse "HotelOps" (Kusto
 * streaming ingestion, keyless with the app's managed identity) and reads history back with KQL. Fabric is optional:
 * without settings, or while it cannot be reached, nothing else in the app waits for it.
 */

const KUSTO_SCOPE = "https://kusto.kusto.windows.net/.default";
const FLUSH_MS = 10_000;
// Rows kept per table while Fabric cannot be reached (oldest dropped first): about an hour of telemetry.
const MAX_QUEUED = 8_000;
// Streaming ingestion takes up to 4 MB per request.
const MAX_BATCH_BYTES = 3_000_000;
const ERROR_LOG_MS = 10 * 60_000;
// The tables every Eventhouse had before the newer ones; streamed to even when the table list can't be read.
const ORIGINAL_TABLES = ["Telemetry", "PlantState", "Detections", "MissionEvents", "Missions", "Conversations", "Messages", "CheckIns", "Assets", "DailyKpis"];
const TABLES_REFRESH_MS = 10 * 60_000;
/** The hotel day (YYYY-MM-DD in the hotel's time zone): "today" for the streamed-rows counter. */
const hotelDay = () => new Intl.DateTimeFormat("en-CA", { timeZone: config.hotel.timeZone }).format(new Date());

export class FabricClient {
  #queue = new Map();
  #timer = null;
  #flushing = null;
  #backoff = new Map();
  #loggedAt = 0;
  #known = new Set(ORIGINAL_TABLES);
  #knownAt = 0;
  // Each table's columns in the Eventhouse, in order (rows are written in that order; unknown until read).
  #columns = new Map();
  #stats = { since: null, rows: 0, byTable: {}, requests: 0, lastAt: null, lastMs: null, errors: 0, lastError: null, lastErrorAt: null, dropped: 0, skipped: {}, today: { date: null, rows: 0, byTable: {} } };

  constructor({ queryUri, database }) {
    this.queryUri = (queryUri ?? "").replace(/\/+$/, "");
    this.database = database ?? "";
  }

  get enabled() {
    return Boolean(this.queryUri && this.database);
  }

  get stats() {
    const queued = [...this.#queue.values()].reduce((sum, lines) => sum + lines.length, 0);
    const today = this.#stats.today.date === hotelDay() ? this.#stats.today : { date: hotelDay(), rows: 0, byTable: {} };
    return { ...this.#stats, byTable: { ...this.#stats.byTable }, skipped: { ...this.#stats.skipped }, today: { ...today, byTable: { ...today.byTable } }, queued, tables: [...this.#known], columns: Object.fromEntries(this.#columns) };
  }

  /** Whether the Eventhouse has this table (newer tables appear once scripts/fabric-setup.js has created them). */
  has(table) {
    return this.#known.has(table);
  }

  /** Whether the Eventhouse table has this column (null while its columns are not known yet). */
  hasColumn(table, column) {
    return this.#columns.has(table) ? this.#columns.get(table).includes(column) : null;
  }

  /** Flushes the queued rows every 10 seconds. */
  start() {
    if (!this.enabled || this.#timer) return;
    this.#stats.since = new Date().toISOString();
    this.#timer = setInterval(() => this.flush(), FLUSH_MS);
    this.#timer.unref();
    this.#readTables();
    // Tables and columns added by scripts/fabric-setup.js while the app runs are picked up within ten minutes.
    setInterval(() => this.#readTables(), TABLES_REFRESH_MS).unref();
  }

  /** Learns which tables exist, so rows for a table that is not set up yet are not sent (and retried forever). */
  async #readTables() {
    this.#knownAt = Date.now();
    try {
      const rows = await this.mgmt(".show tables | project TableName", { timeoutMs: 20_000 });
      if (rows.length) this.#known = new Set(rows.map((r) => r.TableName));
    } catch {
      // throttled or unreachable: keep the list we have and ask again later
      this.#knownAt = Date.now() - TABLES_REFRESH_MS + 60_000;
      return;
    }
    // And each table's columns: rows carry the newer columns only once the table has them.
    try {
      const [row] = await this.mgmt(`.show database ['${this.database.replace(/'/g, "")}'] schema as json`, { timeoutMs: 20_000 });
      const tables = Object.values(JSON.parse(Object.values(row ?? {})[0] ?? "{}").Databases ?? {})[0]?.Tables ?? {};
      for (const [name, table] of Object.entries(tables)) if (schemaOf(name)) this.#columns.set(name, (table.OrderedColumns ?? []).map((c) => c.Name));
    } catch (error) {
      console.warn("[fabric] could not read the table columns (newer columns are left out):", error.message);
    }
  }

  /** Queues rows for a table (objects keyed by column name); they are streamed on the next flush. */
  write(table, rows) {
    if (!this.enabled || !schemaOf(table)) return;
    if (!this.#known.has(table)) {
      this.#stats.skipped[table] = (this.#stats.skipped[table] ?? 0) + (Array.isArray(rows) ? rows.length : 1);
      if (Date.now() - this.#knownAt > TABLES_REFRESH_MS) this.#readTables();
      return;
    }
    const lines = this.#queue.get(table) ?? [];
    const names = this.#columns.get(table) ?? null;
    for (const row of Array.isArray(rows) ? rows : [rows]) lines.push(csvLine(table, { Source: "live", ...row }, names));
    if (lines.length > MAX_QUEUED) {
      this.#stats.dropped += lines.length - MAX_QUEUED;
      lines.splice(0, lines.length - MAX_QUEUED);
    }
    this.#queue.set(table, lines);
  }

  flush() {
    if (!this.enabled || this.#flushing) return this.#flushing ?? Promise.resolve();
    this.#flushing = this.#flushAll().finally(() => (this.#flushing = null));
    return this.#flushing;
  }

  /**
   * Streams to and reads from another KQL database of the Eventhouse (an industry edition's own, e.g. NetworkOps):
   * what is queued goes to the database it was written for first, then the new database's tables are read.
   */
  async useDatabase(name) {
    const next = String(name ?? "").trim();
    if (!next || next === this.database) return false;
    await this.flush().catch(() => {});
    await this.#flushing?.catch(() => {});
    this.#queue.clear();
    this.#backoff.clear();
    this.database = next;
    this.#known = new Set();
    this.#columns.clear();
    this.#knownAt = 0;
    if (this.#timer) await this.#readTables();
    return true;
  }

  async #flushAll() {
    for (const [table, lines] of this.#queue) {
      const wait = this.#backoff.get(table);
      if (wait && Date.now() < wait.until) continue;
      while (lines.length) {
        let bytes = 0;
        let count = 0;
        while (count < lines.length && bytes + lines[count].length + 1 <= MAX_BATCH_BYTES) bytes += lines[count++].length + 1;
        count = Math.max(1, count);
        try {
          const ms = await this.ingest(table, lines.slice(0, count));
          lines.splice(0, count);
          this.#backoff.delete(table);
          Object.assign(this.#stats, { rows: this.#stats.rows + count, requests: this.#stats.requests + 1, lastAt: new Date().toISOString(), lastMs: ms });
          this.#stats.byTable[table] = (this.#stats.byTable[table] ?? 0) + count;
          if (this.#stats.today.date !== hotelDay()) this.#stats.today = { date: hotelDay(), rows: 0, byTable: {} };
          this.#stats.today.rows += count;
          this.#stats.today.byTable[table] = (this.#stats.today.byTable[table] ?? 0) + count;
        } catch (error) {
          // Back off this table (5 s, 10 s, 20 s ... up to 5 minutes), keep its rows for the next attempt and carry on
          // with the other tables. A table the Eventhouse does not have is dropped from the list until it is set up.
          const failures = (wait?.failures ?? 0) + 1;
          this.#backoff.set(table, { failures, until: Date.now() + Math.min(5 * 60_000, 5_000 * 2 ** (failures - 1)) });
          if (/HTTP 404|Table .* could not be found|EntityNotFound|BadRequest_EntityNotFound/i.test(error.message)) {
            this.#known.delete(table);
            this.#queue.delete(table);
          }
          const message = signInExpired(error) ? "the Azure sign-in has expired (run az login)" : error.message;
          Object.assign(this.#stats, { errors: this.#stats.errors + 1, lastError: message.slice(0, 300), lastErrorAt: new Date().toISOString() });
          if (Date.now() - this.#loggedAt > ERROR_LOG_MS) {
            this.#loggedAt = Date.now();
            console.error(`[fabric] streaming to ${table} failed (rows are kept and retried):`, message);
          }
          break;
        }
      }
    }
  }

  async #headers(extra = {}) {
    return { Authorization: `Bearer ${await getToken(KUSTO_SCOPE)}`, ...extra };
  }

  /** Kusto streaming ingestion of CSV lines (in the table's column order) into one table. Returns the time it took. */
  async ingest(table, lines) {
    const started = Date.now();
    const url = `${this.queryUri}/v1/rest/ingest/${encodeURIComponent(this.database)}/${encodeURIComponent(table)}?streamFormat=Csv`;
    const response = await fetch(url, {
      method: "POST",
      headers: await this.#headers({ "Content-Type": "text/csv; charset=utf-8", "Content-Encoding": "gzip" }),
      body: gzipSync(Buffer.from(`${lines.join("\n")}\n`, "utf8")),
      signal: AbortSignal.timeout(60_000),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`streaming ingestion into ${table} returned HTTP ${response.status}: ${text.slice(0, 300)}`);
    return Date.now() - started;
  }

  async #post(path, csl, timeoutMs, properties = null, typed = false) {
    const response = await fetch(`${this.queryUri}${path}`, {
      method: "POST",
      headers: await this.#headers({ "Content-Type": "application/json; charset=utf-8", Accept: "application/json" }),
      body: JSON.stringify({ db: this.database, csl, ...(properties ? { properties: JSON.stringify(properties) } : {}) }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      const body = await response.text();
      throw Object.assign(new Error(`KQL ${path.split("/").pop()} returned HTTP ${response.status}: ${body.slice(0, 400)}`), { httpStatus: response.status, body: body.slice(0, 8000) });
    }
    const result = await response.json();
    const table = result.Tables?.[0];
    if (!table) return typed ? { columns: [], rows: [] } : [];
    const names = table.Columns.map((c) => c.ColumnName);
    const rows = table.Rows.map((row) => Object.fromEntries(names.map((name, i) => [name, row[i]])));
    return typed ? { columns: table.Columns.map((c) => ({ name: c.ColumnName, type: String(c.ColumnType ?? c.DataType ?? "").toLowerCase() })), rows } : rows;
  }

  /** A KQL query; rows as objects. `properties`: client request properties (e.g. a server timeout and result caps). */
  query(csl, { timeoutMs = 20_000, properties = null } = {}) {
    return this.#post("/v1/rest/query", csl, timeoutMs, properties);
  }

  /** A KQL query with its column names and types: { columns: [{ name, type }], rows }. */
  table(csl, { timeoutMs = 20_000, properties = null } = {}) {
    return this.#post("/v1/rest/query", csl, timeoutMs, properties, true);
  }

  /** A KQL management command (.create, .alter, .show ...). */
  mgmt(csl, { timeoutMs = 60_000 } = {}) {
    return this.#post("/v1/rest/mgmt", csl, timeoutMs);
  }
}

export const fabric = new FabricClient({ queryUri: config.fabric.queryUri, database: config.fabric.database });

/** What went wrong with a query, in the Eventhouse's own words (its semantic error rather than "Request is invalid"). */
export function kqlErrorText(error) {
  try {
    const e = JSON.parse(error.body ?? "").error ?? {};
    const text = e["@message"] || e.message;
    if (text) return String(text).replace(/^(Semantic|Syntax) error:\s*/i, "").slice(0, 600);
  } catch {
    // not JSON: fall through to the message
  }
  if (error.name === "TimeoutError" || /aborted|timeout/i.test(error.message)) return "The query took too long and was stopped.";
  return String(error.message ?? error).replace(/^KQL \w+ returned HTTP \d+: /, "").slice(0, 600);
}

const ITEM_PATHS = { workspace: "", eventhouse: "eventhouses", database: "databases", dashboard: "kustodashboards", queryset: "queryworkbenches" };

/** Links into the Fabric portal for the demo (opened by the presenter, who is signed in to Fabric). */
export function fabricLinks() {
  const { workspaceId, eventhouseId, dashboardId, querysetId } = config.fabric;
  // The edition's own database (NetworkOps) when the app reads it, else the hotel's.
  const telecom = config.fabric.databases.telecom && fabric.database === config.fabric.databases.telecom;
  const databaseId = telecom ? config.fabric.databaseIds.telecom || null : config.fabric.databaseId;
  if (!workspaceId) return {};
  const link = (kind, id) => (id || kind === "workspace" ? `https://app.fabric.microsoft.com/groups/${workspaceId}${kind === "workspace" ? "" : `/${ITEM_PATHS[kind]}/${id}`}?experience=fabric-developer` : null);
  return {
    workspace: link("workspace"),
    eventhouse: link("eventhouse", eventhouseId),
    database: link("database", databaseId),
    dashboard: link("dashboard", dashboardId),
    queryset: link("queryset", querysetId),
  };
}
