// Creates (or updates) the hotel's tables and timeline functions in a Fabric Eventhouse KQL database, enables streaming
// ingestion and grants the app's managed identity the right to stream and query. Safe to run again.
//
//   node --env-file=.env scripts/fabric-setup.js [--uri <query URI>] [--db <database>] [--grant <client id>] [--anchor <YYYY-MM-DD>]
//                                                [--tables FolioPostings,Procurement,...]
//
// --tables creates only those tables and their timeline functions ("business" = the report tables): nothing else in the
// database is changed, and the history anchor is kept. Uses your Azure CLI sign-in (az login) locally; you need to be
// an admin of the KQL database (workspace admin or member).
import { config } from "../server/config.js";
import { FabricClient } from "../server/fabric.js";
import { BUSINESS_TABLES, historyShiftCommand, HOTEL_UTC_OFFSET_H, TABLES, TIMELINE } from "../server/fabric-schema.js";

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, arg, i, all) => (arg.startsWith("--") ? [...pairs, [arg.slice(2), all[i + 1]?.startsWith("--") ? true : (all[i + 1] ?? true)]] : pairs), []));
const client = new FabricClient({ queryUri: args.uri ?? config.fabric.queryUri, database: args.db ?? config.fabric.database });
if (!client.enabled) {
  console.error("Set FABRIC_QUERY_URI and FABRIC_DATABASE in .env, or pass --uri and --db.");
  process.exit(1);
}
const only = typeof args.tables === "string" ? new Set(args.tables.split(",").map((t) => t.trim()).flatMap((t) => (t === "business" ? BUSINESS_TABLES : [t]))) : null;
const unknown = only ? [...only].filter((t) => !TABLES[t]) : [];
if (unknown.length) {
  console.error(`Unknown table(s): ${unknown.join(", ")}. Tables: ${Object.keys(TABLES).join(", ")}`);
  process.exit(1);
}
const wanted = (name) => !only || only.has(name);
const db = client.database;
const quote = (text) => `"${String(text).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

async function run(label, csl) {
  try {
    await client.mgmt(csl);
    console.log(`  ok    ${label}`);
    return true;
  } catch (error) {
    console.log(`  FAIL  ${label}: ${error.message}`);
    return false;
  }
}

console.log(`Fabric KQL database ${db} at ${client.queryUri}${only ? ` (only ${[...only].join(", ")})` : ""}`);
const me = await client.query("print who = current_principal_details()");
console.log(`Signed in as ${me[0]?.who?.DisplayName ?? me[0]?.who?.UserPrincipalName ?? "?"}`);

if (!only) await run("streaming ingestion on", `.alter database ['${db}'] policy streamingingestion enable`);

for (const [name, table] of Object.entries(TABLES)) {
  if (!wanted(name)) continue;
  const columns = table.columns.map(([column, type]) => `${column}:${type}`).join(", ");
  await run(`table ${name}`, `.create-merge table ${name} (${columns}) with (docstring=${quote(table.doc)}, folder="Hotel")`);
}

// The day the history ends (exclusive): kept unless --anchor says otherwise (the backfill sets it).
// HistoryShift() returns a scalar, so it must be wrapped in print to be queried.
const existing = await client.query("print Shift = HistoryShift()").catch(() => null);
const dayStart = await client.query("print Start = HotelDayStart()").catch(() => null);
const today = new Intl.DateTimeFormat("en-CA", { timeZone: config.hotel.timeZone }).format(new Date());
const anchorDay = typeof args.anchor === "string" ? args.anchor : existing ? null : today;
if (!only || !dayStart) await run("function HotelDayStart()", `.create-or-alter function with (folder="Timeline", docstring="Start of today in hotel time (Doha, UTC+${HOTEL_UTC_OFFSET_H}), in UTC") HotelDayStart() { startofday(now() + ${HOTEL_UTC_OFFSET_H}h) - ${HOTEL_UTC_OFFSET_H}h }`);
if (anchorDay) await run(`function HistoryShift() (history generated for ${anchorDay})`, historyShiftCommand(anchorDay));

for (const [fn, name] of Object.entries(TIMELINE)) {
  if (!wanted(name)) continue;
  const table = TABLES[name];
  const dates = table.columns.filter(([, type]) => type === "datetime").map(([column]) => `${column} = ${column} + shift`).join(", ");
  // Daily KPIs are dated by the hotel date (00:00 UTC of that date); everything else by the moment it happened.
  const todayStart = table.time === "Date" ? `startofday(now() + ${HOTEL_UTC_OFFSET_H}h)` : "HotelDayStart()";
  const body = `{ let shift = HistoryShift(); let today = ${todayStart}; union (${name} | where Source == "history" | extend ${dates}), (${name} | where Source == "live" and ${table.time} >= today) }`;
  await run(`function ${fn}()`, `.create-or-alter function with (folder="Timeline", docstring=${quote(`${table.doc}: the history up to yesterday, then today's live rows`)}) ${fn}() ${body}`);
}

if (typeof args.grant === "string") {
  if (!config.tenantId) throw new Error("--grant needs the app's tenant: set AZURE_TENANT_ID");
  const principal = `aadapp=${args.grant};${config.tenantId}`;
  await run(`ingestor ${args.grant}`, `.add database ['${db}'] ingestors ('${principal}') 'Hotel concierge app (managed identity)'`);
  await run(`viewer ${args.grant}`, `.add database ['${db}'] viewers ('${principal}') 'Hotel concierge app (managed identity)'`);
}

// OneLake availability: the same tables as Delta in OneLake (Power BI Direct Lake, notebooks, Copilot) with no copy job.
if (args.onelake) {
  for (const name of Object.keys(TABLES).filter(wanted)) await run(`OneLake availability ${name}`, `.alter-merge table ${name} policy mirroring dataformat=parquet with (IsEnabled=true)`);
}

const tables = await client.mgmt(".show tables details | project TableName, TotalRowCount");
console.log("Tables:", tables.map((t) => `${t.TableName} ${t.TotalRowCount}`).join(" · "));
const principals = await client.mgmt(`.show database ['${db}'] principals | project Role, PrincipalDisplayName, PrincipalFQN`);
console.log("Principals:", principals.map((p) => `${p.Role}: ${p.PrincipalDisplayName}`).join(" · "));
