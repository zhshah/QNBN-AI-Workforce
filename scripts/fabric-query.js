// Runs a KQL query against a Fabric KQL database and prints the rows (a developer tool).
//   node --env-file=.env scripts/fabric-query.js [--db HotelOpsDev] [--uri <query URI>] "<KQL>"
import { config } from "../server/config.js";
import { FabricClient } from "../server/fabric.js";

const argv = process.argv.slice(2);
const arg = (name, fallback) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : fallback);
const csl = argv.filter((a, i) => !a.startsWith("--") && !argv[i - 1]?.startsWith("--")).join(" ");
const client = new FabricClient({ queryUri: arg("uri", config.fabric.queryUri), database: arg("db", config.fabric.database || "HotelOpsDev") });
const rows = csl.trim().startsWith(".") ? await client.mgmt(csl) : await client.query(csl);
console.table(rows);
