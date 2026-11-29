/**
 * Read-only KQL for the hotel's Eventhouse: what every query a person or the AI writes must pass before it reaches
 * Fabric (management verbs, plugins, external data and other databases refused, matched on whole words outside strings
 * and comments), and the caps it runs under: one query, a row cap appended, a server timeout and a result-size limit.
 */

const MAX_LENGTH = 6_000;
// Management verbs, plugins, external data and other databases or clusters.
const VERBS = /(?<![\w-])(ingest|purge|drop|alter|create|append|set-or-append|set-or-replace|external_table|externaldata|external_data|evaluate)(?![\w-])/i;
const SCOPES = /(?<![\w.-])(cluster|database|workspace|app|adx)\s*\(/i;
// Query options (`set notruncation;`) would lift the caps.
const OPTIONS = /(^|;)\s*set\s+[\w-]+/i;

/** The query with comments and string literals blanked out (their text can't be a command). */
export function skeleton(kql) {
  return String(kql).replace(/\/\/[^\n]*|@?(['"])(?:\\.|(?!\1)[^\\\n])*\1|```[\s\S]*?```/g, (m) => (m.startsWith("//") ? "" : '""'));
}

/** Why a query may not run (null when it is a single read-only query). */
export function readOnlyProblem(kql) {
  const text = String(kql ?? "").trim();
  if (!text) return "Write a query first.";
  if (text.length > MAX_LENGTH) return `A query can be up to ${MAX_LENGTH.toLocaleString("en-US")} characters.`;
  const bare = skeleton(text);
  if (/(^|;)\s*\./.test(bare)) return "Control commands (starting with a dot) are not allowed here: this editor only reads.";
  const verb = VERBS.exec(bare);
  if (verb) return `“${verb[1]}” is not allowed here: this editor only reads the hotel's tables.`;
  const scope = SCOPES.exec(bare);
  if (scope) return `${scope[1]}() is not allowed here: queries read this database only.`;
  if (OPTIONS.test(bare)) return "Query options (set …) are not allowed here.";
  const statements = bare.split(";").map((s) => s.trim()).filter(Boolean);
  const tabular = statements.filter((s) => !/^(let|declare|alias)\b/i.test(s));
  if (tabular.length !== 1) return tabular.length ? "Run one query at a time (one result, after any let statements)." : "The query needs a result after its let statements.";
  return null;
}

/** The query with a row cap after it (the last statement), trailing semicolons removed. */
export function capped(kql, maxRows) {
  return `${String(kql).trim().replace(/;+\s*$/, "")}\n| take ${maxRows}`;
}

/** Client request properties: the Eventhouse stops the query at the timeout and above the size cap. */
export const limits = ({ timeoutSec = 30, maxRecords = 50_000, maxBytes = 32 * 1024 * 1024 } = {}) => ({
  Options: { servertimeout: `00:00:${String(Math.min(59, timeoutSec)).padStart(2, "0")}`, truncationmaxrecords: maxRecords, truncationmaxsize: maxBytes },
});
