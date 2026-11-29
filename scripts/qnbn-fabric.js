// Microsoft Fabric for the Telecommunications edition: creates QNBN's KQL database (NetworkOps) in the Eventhouse, its
// tables and timeline functions, grants the app's managed identity and loads 90 days of history from the same generator
// as the app and Dynamics 365 (server/qnbn-data.js), so the IDs match everywhere; the NOC, planning and executive tables
// (server/fabric-telecom-noc.js) get theirs through the NOC modules (server/fabric-telecom-noc-history.js). Safe to run
// again: tables and functions are created or merged, never dropped, and the history is refused for a table that already
// has it (use --replace to load it again; live rows stay). --tables limits the backfill to some tables.
//
//   node --env-file=.env scripts/qnbn-fabric.js --db NetworkOps [--create] [--grant <app client id>] [--backfill] [--replace] [--dry]
//                                              [--uri <query URI>] [--step 15] [--tables NetCableCapacity,NetHandovers]
//
// --dry sends nothing and needs no sign-in: it lists the commands and counts the history rows per table.
// Uses your Azure CLI sign-in (az login): you need to be a member or admin of the Fabric workspace.
import { execFileSync } from "node:child_process";
import { config } from "../server/config.js";
import { FabricClient } from "../server/fabric.js";
import { csvLine } from "../server/fabric-schema.js";
import { NETWORK_TABLES, NETWORK_TIMELINE, SHARED_TABLES, telecomHistoryRows } from "../server/fabric-telecom.js";
import { NOC_TABLES } from "../server/fabric-telecom-noc.js";
import { nocHistory } from "../server/fabric-telecom-noc-history.js";
import { NETWORK, networkAlong, networkRoute } from "../server/network-twin.js";
import { dohaMidnight, QNBN_ANCHOR } from "../server/qnbn-data.js";
import { buildQnbnRecords } from "../server/qnbn-commercial.js";

const argv = process.argv.slice(2);
const arg = (name, fallback) => (argv.includes(`--${name}`) ? (argv[argv.indexOf(`--${name}`) + 1] ?? true) : fallback);
const flag = (name) => argv.includes(`--${name}`);
const dbName = String(arg("db", config.fabric.databases.telecom || "NetworkOps"));
const client = new FabricClient({ queryUri: arg("uri", config.fabric.queryUri), database: dbName });
const DRY = flag("dry");
const ONLY = typeof arg("tables") === "string" ? new Set(arg("tables").split(",").map((t) => t.trim()).filter(Boolean)) : null;
const BATCH_BYTES = 3_000_000;
const PARALLEL = 3;
const quote = (text) => `"${String(text).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
const fail = (text) => {
  console.error(text);
  process.exit(1);
};
if (!client.queryUri && !DRY) fail("Set FABRIC_QUERY_URI in .env or pass --uri.");
if (ONLY) for (const name of ONLY) if (!NETWORK_TABLES[name]) fail(`--tables: ${name} is not a NetworkOps table (${Object.keys(NETWORK_TABLES).join(", ")})`);

async function run(label, csl) {
  if (DRY) return console.log(`  dry   ${label}`), true;
  try {
    await client.mgmt(csl);
    console.log(`  ok    ${label}`);
    return true;
  } catch (error) {
    console.log(`  FAIL  ${label}: ${error.message.slice(0, 300)}`);
    return false;
  }
}

// ---- 1. the database itself (Fabric REST API) ----
async function ensureDatabase() {
  if (DRY) return console.log(`  dry   KQL database ${dbName} (created in the Eventhouse if it is missing)`), null;
  const { workspaceId, eventhouseId } = config.fabric;
  if (!workspaceId || !eventhouseId) fail("Set FABRIC_WORKSPACE_ID and FABRIC_EVENTHOUSE_ID to create the database.");
  const token = execFileSync("az", ["account", "get-access-token", "--resource", "https://api.fabric.microsoft.com", "--query", "accessToken", "-o", "tsv"], { encoding: "utf8", shell: process.platform === "win32" }).trim();
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const list = await (await fetch(`https://api.fabric.microsoft.com/v1/workspaces/${workspaceId}/kqlDatabases`, { headers })).json();
  const found = (list.value ?? []).find((d) => d.displayName === dbName);
  if (found) return console.log(`  ok    KQL database ${dbName} exists (${found.id})`), found.id;
  if (DRY) return console.log(`  dry   create KQL database ${dbName}`), null;
  const response = await fetch(`https://api.fabric.microsoft.com/v1/workspaces/${workspaceId}/kqlDatabases`, { method: "POST", headers, body: JSON.stringify({ displayName: dbName, description: "QNBN network operations: RFTS telemetry, alarms, trouble tickets, orders, services, revenue and the AI workforce's missions (Al Thuraya AI Workforce, Telecommunications edition)", creationPayload: { databaseType: "ReadWrite", parentEventhouseItemId: eventhouseId } }) });
  if (![200, 201, 202].includes(response.status)) fail(`Creating ${dbName} failed: HTTP ${response.status} ${(await response.text()).slice(0, 300)}`);
  // 202: the database is being created; wait until it is listed.
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 4000));
    const again = await (await fetch(`https://api.fabric.microsoft.com/v1/workspaces/${workspaceId}/kqlDatabases`, { headers })).json();
    const made = (again.value ?? []).find((d) => d.displayName === dbName);
    if (made) return console.log(`  ok    created KQL database ${dbName} (${made.id})`), made.id;
  }
  fail(`${dbName} was not listed after two minutes: check the workspace.`);
}

// ---- 2. tables, policies, functions, permissions ----
async function setup() {
  await run("streaming ingestion on", `.alter database ['${dbName}'] policy streamingingestion enable`);
  for (const [name, table] of Object.entries(NETWORK_TABLES)) {
    const columns = table.columns.map(([column, type]) => `${column}:${type}`).join(", ");
    await run(`table ${name}`, `.create-merge table ${name} (${columns}) with (docstring=${quote(table.doc)}, folder=${quote(SHARED_TABLES.includes(name) ? "Platform" : "Network")})`);
  }
  const anchorUtc = new Date(dohaMidnight(QNBN_ANCHOR)).toISOString();
  await run("function NetDayStart()", `.create-or-alter function with (folder="Timeline", docstring="Start of today in Doha (UTC+3), in UTC") NetDayStart() { startofday(now() + 3h) - 3h }`);
  await run(`function HistoryShift() (history generated for ${QNBN_ANCHOR})`, `.create-or-alter function with (folder="Timeline", docstring="How far the 90-day history moves forward so it always ends yesterday (generated for the Doha day ${QNBN_ANCHOR})") HistoryShift() { NetDayStart() - datetime(${anchorUtc}) }`);
  for (const [fn, name] of Object.entries(NETWORK_TIMELINE)) {
    const table = NETWORK_TABLES[name];
    const dates = table.columns.filter(([, type]) => type === "datetime").map(([column]) => `${column} = ${column} + shift`).join(", ");
    // Calendar records (invoices, payments, disputes, agreements, reviews) keep their real dates: the history as it is, then every live row since it ends.
    const body = table.fixed ? `{ union (${name} | where Source == "history"), (${name} | where Source == "live" and ${table.time} >= datetime(${anchorUtc})) }` : `{ let shift = HistoryShift(); let today = NetDayStart(); union (${name} | where Source == "history" | extend ${dates}), (${name} | where Source == "live" and ${table.time} >= today) }`;
    await run(`function ${fn}()`, `.create-or-alter function with (folder="Timeline", docstring=${quote(`${table.doc}: the history up to yesterday, then today's live rows`)}) ${fn}() ${body}`);
  }
  // The platform's shared reports (business case, value ledger, AI usage) call the hotel's names: same data here.
  const ALIASES = { HotelDayStart: "NetDayStart", HotelMissions: "NetMissions", HotelMissionEvents: "NetMissionEvents", HotelConversations: "NetConversations", HotelMessages: "NetMessages", HotelDecisions: "NetDecisions", HotelValue: "NetValue", HotelAiUsage: "NetAiUsage", HotelIntegration: "NetIntegration" };
  for (const [alias, target] of Object.entries(ALIASES)) await run(`function ${alias}() → ${target}()`, `.create-or-alter function with (folder="Compatibility", docstring="The platform's shared name for ${target}() (the same rows)") ${alias}() { ${target}() }`);
  if (typeof arg("grant") === "string") {
    if (!config.tenantId) throw new Error("--grant needs the app's tenant: set AZURE_TENANT_ID");
    const principal = `aadapp=${arg("grant")};${config.tenantId}`;
    await run(`ingestor ${arg("grant")}`, `.add database ['${dbName}'] ingestors ('${principal}') 'Al Thuraya AI Workforce (managed identity)'`);
    await run(`viewer ${arg("grant")}`, `.add database ['${dbName}'] viewers ('${principal}') 'Al Thuraya AI Workforce (managed identity)'`);
  }
}

// ---- 3. the 90-day history ----
async function backfill() {
  const data = buildQnbnRecords({ net: NETWORK, route: networkRoute, along: networkAlong, anchor: QNBN_ANCHOR });
  const wanted = (table) => !ONLY || ONLY.has(table);
  // The network's and the commercial records' tables (all at once), then the NOC tables through the NOC modules.
  const rows = Object.keys(NETWORK_TABLES).some((t) => !NOC_TABLES[t] && wanted(t)) ? telecomHistoryRows({ data, net: NETWORK, stepMin: Number(arg("step", 15)) }) : {};
  if (Object.keys(NOC_TABLES).some(wanted)) {
    const noc = await nocHistory({ data, net: NETWORK });
    Object.assign(rows, noc.rows);
    for (const s of noc.skipped) console.log(`  note  ${s.table}: no history (${s.reason})`);
  }
  for (const table of Object.keys(rows)) if (!wanted(table)) delete rows[table];
  const total = Object.values(rows).reduce((sum, list) => sum + list.length, 0);
  console.log(`History for ${QNBN_ANCHOR}: ${total.toLocaleString("en-US")} rows${ONLY ? ` (${[...ONLY].join(", ")})` : ""}`);
  for (const [table, list] of Object.entries(rows)) if (list.length) console.log(`  ${table.padEnd(20)} ${list.length.toLocaleString("en-US")}`);
  if (DRY) return;
  for (const [table, list] of Object.entries(rows)) {
    if (!list.length) continue;
    const existing = await client.query(`${table} | where Source == "history" | count`).catch(() => [{ Count: 0 }]);
    if (existing[0]?.Count) {
      if (!flag("replace")) {
        console.log(`  skip  ${table}: ${existing[0].Count} history rows already there (--replace to load again)`);
        continue;
      }
      await run(`clear ${table} history`, `.delete table ${table} records <| ${table} | where Source == "history"`);
    }
    const lines = list.map((row) => csvLine(table, row));
    const batches = [];
    for (let i = 0; i < lines.length; ) {
      let bytes = 0;
      let j = i;
      while (j < lines.length && bytes + lines[j].length + 1 <= BATCH_BYTES) bytes += lines[j++].length + 1;
      batches.push(lines.slice(i, Math.max(j, i + 1)));
      i = Math.max(j, i + 1);
    }
    let done = 0;
    const started = Date.now();
    for (let i = 0; i < batches.length; i += PARALLEL) {
      await Promise.all(batches.slice(i, i + PARALLEL).map(async (batch) => {
        for (let attempt = 0; ; attempt++) {
          try {
            await client.ingest(table, batch);
            done += batch.length;
            return;
          } catch (error) {
            if (attempt >= 6) throw error;
            await new Promise((r) => setTimeout(r, 3000 * 2 ** attempt));
          }
        }
      }));
    }
    console.log(`  ok    ${table}: ${done.toLocaleString("en-US")} rows in ${batches.length} batches (${((Date.now() - started) / 1000).toFixed(1)} s)`);
  }
}

console.log(`Fabric KQL database ${dbName} at ${client.queryUri || "(no query URI)"}${DRY ? " (dry run: nothing is sent)" : ""}`);
if (flag("create")) await ensureDatabase();
if (!DRY) {
  const me = await client.query("print who = current_principal_details()").catch((error) => fail(`Cannot reach ${dbName}: ${error.message.slice(0, 200)}`));
  console.log(`Signed in as ${me[0]?.who?.DisplayName ?? me[0]?.who?.UserPrincipalName ?? "?"}`);
}
await setup();
if (flag("backfill") || DRY) await backfill();
console.log("Done.");
