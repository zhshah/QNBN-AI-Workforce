// The Telecommunications edition's organisation renamed in its Microsoft Fabric KQL database (NetworkOps): each row whose
// text names the organisation by the other name is rewritten in place (.update table) with the rules of
// server/rebrand.js, written in KQL (whole words only; codes such as ACC-QNBN and QNBN-CS-RY stay as they are). Text
// inside JSON columns is renamed too; nothing else in a row changes. Without --apply it reports, per table, how many
// rows would change and one row before and after.
//
//   node --env-file=.env scripts/rebrand-fabric.js [--db NetworkOps] [--uri <query URI>] [--to qnbn|althuraya] [--apply]
//
// --to is the name to give (the code's by default: QNBN). Uses your Azure CLI sign-in (az login): you need to be an
// admin of the KQL database.
import { config } from "../server/config.js";
import { FabricClient } from "../server/fabric.js";
import { BRAND } from "../server/rebrand.js";

const argv = process.argv.slice(2);
const arg = (name, fallback) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : fallback);
const APPLY = argv.includes("--apply");
const TO = String(arg("to", BRAND));
if (!["qnbn", "althuraya"].includes(TO)) throw new Error("--to is qnbn or althuraya");
const dbName = String(arg("db", config.fabric.databases.telecom || "NetworkOps"));
const client = new FabricClient({ queryUri: arg("uri", config.fabric.queryUri), database: dbName });

// RE2 has no lookarounds: the characters on either side of the word are captured and written back. A rule that needs
// the character before the name runs twice, so that two names separated by one character are both renamed.
const TO_ALTHURAYA = String.raw`let rb = (s: string) {
  let a = replace_string(replace_string(replace_string(replace_string(s, "Qatar National Broadband Network (QNBN)", "Al Thuraya Broadband Network"), "QNBN (Qatar National Broadband Network)", "Al Thuraya Broadband Network"), "Qatar National Broadband Network", "Al Thuraya Broadband Network"), "QATAR NATIONAL BROADBAND NETWORK", "AL THURAYA BROADBAND NETWORK");
  let b = replace_string(replace_regex(replace_string(a, "Qatar National Broadband", "Al Thuraya Broadband"), @"https?://(?:www\.)?qnbn\.qa", "https://althuraya-broadband.example"), "qnbn.qa", "althuraya-broadband.example");
  let c = replace_string(b, "800 7626", "800 2848");
  let d = replace_regex(c, @"(^|[^A-Za-z0-9_\-@./\\])([aA]) QNBN([^A-Za-z0-9_\-]|$)", @"\1\2n Al Thuraya Broadband\3");
  let e = replace_regex(d, @"(^|[^A-Za-z0-9_\-@./\\])QNBN([^A-Za-z0-9_\-]|$)", @"\1Al Thuraya Broadband\2");
  replace_regex(e, @"(^|[^A-Za-z0-9_\-@./\\])QNBN([^A-Za-z0-9_\-]|$)", @"\1Al Thuraya Broadband\2")
};`;
// "Al Thuraya Broadband Network Operations" was "QNBN Network Operations"; "an" before the name was "a".
const TO_QNBN = String.raw`let rb = (s: string) {
  let a = replace_string(s, "AL THURAYA BROADBAND NETWORK", "QATAR NATIONAL BROADBAND NETWORK");
  let an = @"(^|[^A-Za-z0-9_\-@./\\])([aA])n (Al Thuraya Broadband|AL THURAYA BROADBAND)([^A-Za-z0-9_]|$)";
  let b = replace_regex(replace_regex(a, an, @"\1\2 \3\4"), an, @"\1\2 \3\4");
  let c = replace_string(replace_string(b, "Al Thuraya Broadband Network Operations", "QNBN Network Operations"), "Al Thuraya Broadband Network", "Qatar National Broadband Network");
  let d = replace_string(replace_string(replace_regex(c, @"https?://(?:www\.)?althuraya-broadband\.example", "https://qnbn.qa"), "althuraya-broadband.example", "qnbn.qa"), "800 2848", "800 7626");
  let e = replace_regex(replace_regex(d, @"Al Thuraya Broadband([^A-Za-z0-9_]|$)", @"QNBN\1"), @"AL THURAYA BROADBAND([^A-Za-z0-9_]|$)", @"QNBN\1");
  let r = @"(^|[^A-Za-z0-9_\-])AlThurayaBroadband-([A-Z][a-z]+)([^A-Za-z0-9_\-]|$)";
  replace_string(replace_regex(replace_regex(e, r, @"\1QNBN-\2\3"), r, @"\1QNBN-\2\3"), "ext_AlThurayaBroadbandAIWorkforce", "ext_QNBNAIWorkforce")
};`;
const RB = TO === "qnbn" ? TO_QNBN : TO_ALTHURAYA;
const HAS = TO === "qnbn" ? `(* has "Al Thuraya Broadband" or * has "AlThurayaBroadband" or * has "althuraya-broadband.example" or * has "800 2848")` : `(* has "QNBN" or * has "Qatar National Broadband" or * has "qnbn.qa" or * has "800 7626")`;
const ident = (name) => `['${name.replace(/'/g, "\\'")}']`;

const tables = (await client.mgmt(".show tables | project TableName")).map((r) => r.TableName);
const views = await client.mgmt(".show materialized-views | project Name, SourceTable").catch(() => []);
const summary = [];
for (const table of tables) {
  const columns = (await client.query(`${ident(table)} | getschema | project ColumnName, ColumnType`)).filter((c) => c.ColumnType === "string" || c.ColumnType === "dynamic");
  if (!columns.length) continue;
  const strings = columns.filter((c) => c.ColumnType === "string").map((c) => ident(c.ColumnName));
  // JSON objects and arrays are renamed as text and read back; a plain value in a dynamic column is left as it is.
  const objects = columns.filter((c) => c.ColumnType === "dynamic").map((c) => ident(c.ColumnName));
  const changes = [...strings.map((c) => `rb(${c}) != ${c}`), ...objects.map((c) => `(gettype(${c}) in ("dictionary", "array") and rb(tostring(${c})) != tostring(${c}))`)].join(" or ");
  const before = `${ident(table)} | where ${HAS} | where ${changes}`;
  const after = `${before} | extend ${[...strings.map((c) => `${c} = rb(${c})`), ...objects.map((c) => `${c} = iff(gettype(${c}) in ("dictionary", "array"), todynamic(rb(tostring(${c}))), ${c})`)].join(", ")}`;
  const [{ Rows }] = await client.query(`${RB}\n${before} | count | project Rows = Count`, { timeoutMs: 120_000 });
  if (!Rows) continue;
  if (views.some((v) => v.SourceTable === table)) {
    summary.push({ table, rows: Rows, skipped: "a materialized view reads it" });
    continue;
  }
  const sample = await client.query(`${RB}\nlet B = ${before} | take 1; let A = ${after} | take 1; union (B | extend Which = "before"), (A | extend Which = "after")`, { timeoutMs: 120_000 }).catch(() => []);
  const shown = sample.map((row) => `${row.Which}: ${JSON.stringify(Object.fromEntries(Object.entries(row).filter(([k, v]) => k !== "Which" && /QNBN|Qatar National|Al Thuraya Broadband/.test(JSON.stringify(v))))).slice(0, 260)}`);
  let result = null;
  if (APPLY) {
    const rows = await client.mgmt(`.update table ${ident(table)} delete D append A <|\n${RB}\nlet D = ${before};\nlet A = ${after};`, { timeoutMs: 600_000 });
    // One row per extent touched, deleted or appended (its Action), with its row count.
    result = rows.reduce((n, r) => {
      const key = /append/i.test(String(r.Action ?? "")) ? "appended" : /delete/i.test(String(r.Action ?? "")) ? "deleted" : "rows";
      n[key] = (n[key] ?? 0) + (Number(r.RowCount ?? 0) || 0);
      return n;
    }, {});
  }
  summary.push({ table, rows: Rows, ...(result ? { result } : {}), sample: shown });
  console.log(`${APPLY ? "renamed" : "[dry] would rename"} ${table}: ${Rows} rows${result ? ` (${JSON.stringify(result)})` : ""}`);
  for (const line of shown) console.log(`    ${line}`);
}
const left = APPLY ? await client.query(`search ${HAS.replace(/\* has /g, "")} | summarize Rows = count() by $table`).catch(() => null) : null;
console.log(JSON.stringify({ apply: APPLY, db: dbName, tables: summary.map(({ sample, ...s }) => s), ...(left ? { stillMatching: left } : {}) }, null, 1));
