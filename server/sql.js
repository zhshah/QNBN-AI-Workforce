import sql from "mssql";
import { config } from "./config.js";
import { credential } from "./azure.js";

/**
 * The platform's shared Azure SQL connection for its own stores (the audit log, and any feature that keeps history in the
 * database): the same database as the Designer (SQL_SERVER, SQL_DATABASE, or Admin › Data & storage), signed in with
 * the app's managed identity through Microsoft Entra ID (no passwords). One small pool, opened on first use and opened
 * again after a failure (at most every 30 seconds), so a database that is down never slows a request.
 */

const RETRY_MS = 30_000;
// The driver asks for a token on every new connection: one is reused until shortly before it expires.
const tokens = new Map();
const sqlCredential = {
  async getToken(scopes, options) {
    const key = [scopes].flat().join(" ");
    const cached = tokens.get(key);
    if (cached && cached.expiresOnTimestamp - Date.now() > 5 * 60_000) return cached;
    const token = await credential.getToken(scopes, options);
    tokens.set(key, token);
    return token;
  },
};

let pool = null;
let opening = null;
let lastError = null;
let lastFailureAt = 0;
let connectedAt = null;

/** Whether a database is set up for the platform (SQL_SERVER and SQL_DATABASE, or Admin › Data & storage). */
export const sqlConfigured = () => Boolean(config.designer?.sqlServer && config.designer?.sqlDatabase);

/** A plain reason a database call failed (login, firewall, network), never a stack. */
export function sqlReason(error) {
  const message = String(error?.message ?? error ?? "unknown error");
  if (/login failed|token-identified principal/i.test(message)) return `the app's identity may not sign in to the database (${message.slice(0, 160)})`;
  if (/not allowed to access the server|firewall/i.test(message)) return "the database's firewall or private endpoint does not let the app in";
  if (/ETIMEOUT|ESOCKET|ECONNREFUSED|ENOTFOUND|getaddrinfo/i.test(message)) return `the database could not be reached (${message.slice(0, 120)})`;
  return message.slice(0, 240);
}

/** The pool, connected; throws (quickly while the last attempt failed recently) when the database is not reachable. */
export async function sqlPool() {
  if (!sqlConfigured()) throw Object.assign(new Error("Azure SQL is not set up (SQL_SERVER and SQL_DATABASE)"), { code: "SQL_NOT_CONFIGURED" });
  if (pool?.connected) return pool;
  if (opening) return opening;
  if (lastError && Date.now() - lastFailureAt < RETRY_MS) throw Object.assign(new Error(lastError), { code: "SQL_UNAVAILABLE" });
  opening = (async () => {
    pool?.close().catch(() => {});
    pool = null;
    const next = new sql.ConnectionPool({
      server: config.designer.sqlServer,
      database: config.designer.sqlDatabase,
      port: 1433,
      options: { encrypt: true, trustServerCertificate: false },
      authentication: { type: "token-credential", options: { credential: sqlCredential } },
      connectionTimeout: 30_000,
      requestTimeout: 30_000,
      pool: { max: 4, min: 0, idleTimeoutMillis: 60_000 },
    });
    next.on("error", (error) => {
      lastError = sqlReason(error);
      lastFailureAt = Date.now();
      console.error("[sql] pool error:", lastError);
    });
    try {
      await next.connect();
      pool = next;
      lastError = null;
      connectedAt = new Date().toISOString();
      return pool;
    } catch (error) {
      next.close().catch(() => {});
      lastError = sqlReason(error);
      lastFailureAt = Date.now();
      throw Object.assign(new Error(lastError), { code: "SQL_UNAVAILABLE" });
    }
  })().finally(() => {
    opening = null;
  });
  return opening;
}

/** What the platform knows about its database connection right now (Admin, the audit log's status). */
export function sqlStatus() {
  return {
    configured: sqlConfigured(),
    connected: Boolean(pool?.connected),
    server: config.designer?.sqlServer || null,
    database: config.designer?.sqlDatabase || null,
    connectedAt,
    error: lastError,
    failedAt: lastFailureAt ? new Date(lastFailureAt).toISOString() : null,
  };
}

/** Closes the pool (the tests, and a clean stop). */
export async function sqlClose() {
  const current = pool;
  pool = null;
  await current?.close().catch(() => {});
}

export { sql };
