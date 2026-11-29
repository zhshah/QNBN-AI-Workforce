// Loads the 90 days before the history's anchor day into the Fabric KQL database (server/fabric-history.js), then points
// the timeline functions at today so the history always ends yesterday. Uses your Azure CLI sign-in locally.
//
//   node --env-file=.env scripts/fabric-backfill.js [--db HotelOps] [--uri <query URI>] [--days 90] [--step 5] [--replace] [--dry]
//                                                   [--anchor YYYY-MM-DD] [--tables FolioPostings,Procurement]
//
//   --tables   only these tables (comma-separated, or "business" for the report tables and the three that only had live
//              rows): their history is added beside the other tables' rows, which are not touched, and the existing
//              history anchor (HistoryShift) is kept, so the new rows line up with the rest
//   --replace  first removes the earlier history rows of the tables loaded (live rows stay); without it, a table that
//              already has history is refused (no duplicates)
//   --dry      only counts the rows and their size
//   --anchor   the hotel day the history ends before: default the database's current anchor (else today); with
//              --tables it must be that anchor (add --force to use another)
import { config } from "../server/config.js";
import { FabricClient } from "../server/fabric.js";
import { BUSINESS_TABLES, csvLine, historyShiftCommand, HOTEL_UTC_OFFSET_H, LIVE_ONLY_TABLES, TABLES, TIMELINE } from "../server/fabric-schema.js";
import { historyRows } from "../server/fabric-history.js";
import { DEFAULT_ASSETS } from "../server/facility-assets.js";

const argv = process.argv.slice(2);
const arg = (name, fallback) => (argv.includes(`--${name}`) ? (argv[argv.indexOf(`--${name}`) + 1] ?? true) : fallback);
const client = new FabricClient({ queryUri: arg("uri", config.fabric.queryUri), database: arg("db", config.fabric.database) });
const days = Number(arg("days", 90));
const stepMin = Number(arg("step", 5));
const dry = argv.includes("--dry");
const replace = argv.includes("--replace");
const listed = typeof arg("tables") === "string" ? String(arg("tables")).split(",").map((t) => t.trim()).filter(Boolean) : null;
const only = listed ? new Set(listed.flatMap((t) => (t === "business" ? [...BUSINESS_TABLES, ...LIVE_ONLY_TABLES] : [t]))) : null;
const wanted = (table) => !only || only.has(table);
const BATCH_BYTES = 3_000_000;
const PARALLEL = 3;
const fail = (text) => {
  console.error(text);
  process.exit(1);
};
if (!client.enabled) fail("Set FABRIC_QUERY_URI and FABRIC_DATABASE in .env, or pass --uri and --db.");
const unknown = only ? [...only].filter((t) => !TABLES[t]) : [];
if (unknown.length) fail(`Unknown table(s): ${unknown.join(", ")}. Tables: ${Object.keys(TABLES).join(", ")}`);

// The day the database's history already ends before: HistoryShift() = HotelDayStart() - the anchor's midnight.
const today = new Intl.DateTimeFormat("en-CA", { timeZone: config.hotel.timeZone }).format(new Date());
const current = await client
  .query("print Anchor = HotelDayStart() - HistoryShift()")
  .then(([row]) => new Date(new Date(row.Anchor).getTime() + HOTEL_UTC_OFFSET_H * 3_600_000).toISOString().slice(0, 10))
  .catch(() => null);
const asked = typeof arg("anchor") === "string" ? arg("anchor") : null;
if (only && asked && current && asked !== current && !argv.includes("--force")) fail(`The database's history ends before ${current}: rows for ${asked} would not line up with it. Leave out --anchor (or add --force).`);
const anchorDay = asked ?? current ?? today;
console.log(`History: ${days} days before ${anchorDay}, telemetry every ${stepMin} min → ${client.database} at ${client.queryUri}${only ? ` (only ${[...only].join(", ")})` : ""}${dry ? " (dry run)" : ""}`);

// The tables must exist (scripts/fabric-setup.js creates them), and must not have history yet unless it is replaced.
const tables = Object.keys(TABLES).filter(wanted);
const existing = new Set((await client.mgmt(".show tables | project TableName")).map((r) => r.TableName));
const missing = tables.filter((t) => !existing.has(t));
if (missing.length) fail(`Not in ${client.database} yet: ${missing.join(", ")}. Run first: node --env-file=.env scripts/fabric-setup.js --db ${client.database} --tables ${missing.join(",")}`);
const loaded = await client.query(`union withsource=T ${tables.join(", ")} | where Source in ("history", "registry") | summarize Rows = count() by T`);
const filled = loaded.filter((r) => r.Rows > 0);
if (filled.length && !replace && !dry) fail(`Already has history: ${filled.map((r) => `${r.T} (${r.Rows.toLocaleString("en-US")} rows)`).join(", ")}. Add --replace to load it again (only the history rows of these tables are removed).`);

if (replace && !dry) {
  for (const table of tables) {
    await client.mgmt(`.delete table ${table} records <| ${table} | where Source in ("history", "registry")`, { timeoutMs: 300_000 });
    console.log(`  cleared history from ${table}`);
  }
}

const counts = {};
const bytes = {};
const batches = new Map();
const inFlight = new Set();
let sent = 0;
const started = Date.now();

async function send(table, lines) {
  for (let attempt = 1; ; attempt++) {
    try {
      await client.ingest(table, lines);
      sent += lines.length;
      return;
    } catch (error) {
      if (attempt >= 5) throw error;
      console.log(`  retry ${table} (${error.message.slice(0, 160)})`);
      await new Promise((resolve) => setTimeout(resolve, 3000 * attempt));
    }
  }
}

async function queue(table, lines) {
  if (dry) return;
  while (inFlight.size >= PARALLEL) await Promise.race(inFlight);
  const job = send(table, lines).finally(() => inFlight.delete(job));
  inFlight.add(job);
}

function add(table, line) {
  if (!wanted(table)) return null;
  counts[table] = (counts[table] ?? 0) + 1;
  bytes[table] = (bytes[table] ?? 0) + line.length + 1;
  const batch = batches.get(table) ?? { lines: [], size: 0 };
  batch.lines.push(line);
  batch.size += line.length + 1;
  batches.set(table, batch);
  if (batch.size >= BATCH_BYTES) {
    batches.delete(table);
    return queue(table, batch.lines);
  }
  return null;
}

let kpis = 0;
let lastLog = Date.now();
for (const [table, line] of historyRows({ anchorDay, days, stepMin, onDay: () => kpis++, tables: new Set(tables) })) {
  const pending = add(table, line);
  if (pending) await pending;
  if (Date.now() - lastLog > 15_000) {
    lastLog = Date.now();
    console.log(`  day ${kpis}/${days} · ${sent.toLocaleString("en-US")} rows sent`);
  }
}
// The asset registry as it is today (the timeline functions do not shift it).
const registryAt = new Date().toISOString();
for (const a of DEFAULT_ASSETS) add("Assets", csvLine("Assets", { Timestamp: registryAt, AssetId: a.id, Name: a.name, Kind: a.kind, Zone: a.zone, SystemName: a.system, Spec: a.spec, Sensors: a.sensors, Registry: "Azure SQL · concierge-designer", Source: "registry" }));
for (const [table, batch] of batches) await queue(table, batch.lines);
await Promise.all(inFlight);

const total = Object.values(counts).reduce((s, n) => s + n, 0);
const mb = Object.values(bytes).reduce((s, n) => s + n, 0) / 1e6;
console.log(`${dry ? "Would send" : "Sent"} ${total.toLocaleString("en-US")} rows (${mb.toFixed(0)} MB of CSV) in ${Math.round((Date.now() - started) / 1000)} s:`);
for (const table of Object.keys(counts)) console.log(`  ${table.padEnd(18)} ${counts[table].toLocaleString("en-US").padStart(10)}  ${(bytes[table] / 1e6).toFixed(1)} MB`);

if (!dry) {
  // A full load sets the anchor; loading some tables keeps the one the other tables' history was made for.
  if (!only || !current) {
    await client.mgmt(historyShiftCommand(anchorDay));
    console.log(`HistoryShift() now anchored on ${anchorDay}: the history ends yesterday, every day.`);
  } else console.log(`HistoryShift() kept (anchored on ${current}): the new rows line up with the other tables.`);
  // Streaming ingestion makes rows queryable within seconds; give the last batches a moment.
  await new Promise((resolve) => setTimeout(resolve, 5000));
  for (const [fn, table] of Object.entries(TIMELINE)) {
    if (!wanted(table) || !counts[table]) continue;
    const time = TABLES[table].time;
    const [check] = await client.query(`${fn}() | summarize Rows = count(), From = min(${time}), To = max(${time})`).catch((error) => [{ error: error.message.slice(0, 120) }]);
    console.log(`  ${`${fn}()`.padEnd(22)} ${JSON.stringify(check)}`);
  }
}
process.exit(0);
