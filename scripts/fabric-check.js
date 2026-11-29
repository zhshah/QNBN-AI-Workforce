// Round trip: stream two rows into a KQL database, then read them back (the dev database by default).
//   node --env-file=.env scripts/fabric-check.js [--db HotelOpsDev] [--uri <query URI>]
import { config } from "../server/config.js";
import { FabricClient } from "../server/fabric.js";

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const client = new FabricClient({ queryUri: arg("uri", config.fabric.queryUri), database: arg("db", "HotelOpsDev") });
const marker = `check-${Date.now().toString(36)}`;
const at = new Date().toISOString();
const ms = await client.ingest("Telemetry", [
  `${at},${marker},Check,check,Test,Test,metric,"Round trip, with a comma",1.5,u,ok,check`,
  `${at},${marker},Check,check,Test,Test,metric2,Plain,2.5,u,ok,check`,
]);
console.log(`Streamed 2 rows in ${ms} ms`);
const rows = await client.query(`Telemetry | where AssetId == "${marker}" | project Timestamp, Metric, Label, Value, Source`);
console.log(`Read back ${rows.length} rows:`, JSON.stringify(rows));
