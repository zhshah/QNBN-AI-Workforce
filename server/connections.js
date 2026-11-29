import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { ClientSecretCredential } from "@azure/identity";
import { auditLog } from "./audit-log.js";
import { config } from "./config.js";
import { getToken } from "./azure.js";
import { AGENTS } from "./personas.js";
import { secretSource, secretValue } from "./secrets.js";
import { settings } from "./settings.js";

/**
 * Connections: the organisation's other systems (a ticketing or billing API, an ERP, any HTTPS service), set up in
 * Admin › Connections with no code: where each one is, how the app signs in to it and what may be called. Designed
 * processes call them (Designer › Run a platform action › Call a connected system), and so do the AI agents a connection
 * is open to (the action connection.call, under the agents' permission “Call connected systems' APIs”).
 *
 * Secrets never sit in the settings: a connection names the variable holding its key (always named CONNECTION_…, so a
 * connection can never read the app's own keys), set in the app and kept in Key Vault (server/secrets.js) or the
 * container's environment variable, and the app shows only whether it is set and where from. Every call stays on the
 * connection's own host and under its address, follows no redirect, never reaches this machine or the cloud's metadata
 * services (nor a private network, unless the connection allows it: deployments in a private network call internal
 * endpoints), uses only the methods and paths the connection allows, and reads at most 200 KB of the answer.
 */

export const AREA = "Connections";
export const SECRET_PREFIX = "CONNECTION_";
export const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];
export const MAX_RESPONSE_BYTES = 200 * 1024;
const MAX_REQUEST_BYTES = 100 * 1024;
const SLUG = /^[a-z][a-z0-9-]{1,39}$/;
const ENV_VAR = /^CONNECTION_[A-Z0-9_]{1,100}$/;
const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,64}$/;
const HEADER_LINE = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,64}:\s*[^\r\n]{1,300}$/;
const PATH_PREFIX = /^\/[^\s?#\\]{0,199}$/;
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TENANT = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[a-z0-9-]+(\.[a-z0-9-]+)+)$/i;
// Headers HTTP itself sets, which neither an administrator nor a caller chooses.
const RESERVED = new Set(["host", "content-length", "transfer-encoding", "connection", "keep-alive", "upgrade", "te", "trailer", "proxy-connection", "expect"]);
// Header names that carry secrets: never default headers (the connection signs in instead), never a caller's.
const SECRET_HEADER = /^(authorization|proxy-authorization|cookie|set-cookie)$|api[-_]?key|secret|token|password|passwd|signature|credential|session/i;
// What a caller is shown of an answer's headers.
const SAFE_HEADERS = ["content-type", "content-length", "content-language", "date", "etag", "last-modified", "location", "retry-after", "cache-control", "x-request-id", "x-ms-request-id", "request-id", "x-correlation-id", "x-total-count", "link"];

export const AUTH_KINDS = [
  { value: "none", label: "No sign-in" },
  { value: "api-key", label: "An API key in a header" },
  { value: "bearer", label: "A bearer token" },
  { value: "basic", label: "A user name and password" },
  { value: "managed-identity", label: "The app's own identity (Microsoft Entra ID)" },
  { value: "client-credentials", label: "An app registration and its client secret (Microsoft Entra ID)" },
];
const AUTH_LABEL = Object.fromEntries(AUTH_KINDS.map((k) => [k.value, k.label]));
// Which settings each kind of sign-in needs.
export const AUTH_NEEDS = { none: [], "api-key": ["headerName", "secretVar"], bearer: ["secretVar"], basic: ["userName", "secretVar"], "managed-identity": ["scope"], "client-credentials": ["tenantId", "clientId", "secretVar", "scope"] };

const clip = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);
const fail = (status, message, extra = {}) => Object.assign(new Error(message), { status, ...extra });
const lower = (value) => String(value ?? "").trim().toLowerCase();

export const connectionSettings = settings.define({
  id: "connections",
  title: "Connected systems",
  area: AREA,
  description: "The organisation's other systems the app may call: each one's address, how the app signs in (its own identity, or a key or secret set here and kept in Key Vault, or the deployment's), the methods and paths allowed, and whether AI agents may use it. Applies at once.",
  read: "admin",
  apply: "live",
  fields: [
    {
      key: "connections",
      label: "Connections",
      type: "list",
      unique: "id",
      max: 40,
      addLabel: "Add a connection",
      fields: [
        { key: "id", label: "ID", type: "text", max: 40, required: true, pattern: SLUG, patternHelp: "lower-case letters, digits and hyphens, starting with a letter (2 to 40)", default: "new-system" },
        { key: "name", label: "Name", type: "text", max: 80, required: true, default: "New system" },
        { key: "description", label: "What it is", type: "text", max: 300, default: "" },
        { key: "baseUrl", label: "Address", type: "text", max: 300, placeholder: "https://api.example.com/v1", default: "" },
        { key: "auth", label: "Signs in with", type: "select", options: AUTH_KINDS, default: "none" },
        { key: "headerName", label: "API key header", type: "text", max: 64, pattern: TOKEN, patternHelp: "a header name such as X-Api-Key", default: "" },
        { key: "secretVar", label: "Secret's environment variable", type: "text", max: 120, pattern: ENV_VAR, patternHelp: `an environment variable named ${SECRET_PREFIX}…, in capitals (letters, digits and _)`, default: "" },
        { key: "userName", label: "User name", type: "text", max: 120, default: "" },
        { key: "scope", label: "Token scope", type: "text", max: 300, placeholder: "api://…/.default", default: "" },
        { key: "tenantId", label: "Tenant", type: "text", max: 120, default: "" },
        { key: "clientId", label: "Client ID", type: "text", max: 64, default: "" },
        { key: "headers", label: "Default headers", type: "tags", pattern: HEADER_LINE, patternHelp: "a header as Name: value", itemMax: 370, max: 20, default: [] },
        { key: "methods", label: "Allowed methods", type: "tags", options: METHODS, default: ["GET"] },
        { key: "paths", label: "Allowed paths", type: "tags", pattern: PATH_PREFIX, patternHelp: "a path starting with /", itemMax: 200, max: 20, default: [] },
        { key: "testPath", label: "Test path", type: "text", max: 200, default: "" },
        { key: "timeoutSeconds", label: "Timeout", type: "number", integer: true, min: 1, max: 60, unit: "seconds", default: 15 },
        { key: "agents", label: "AI agents may use it", type: "toggle", default: false },
        { key: "privateNetwork", label: "Private network addresses allowed", type: "toggle", default: false },
        { key: "enabled", label: "On", type: "toggle", default: true },
      ],
      default: [],
    },
  ],
  validate: ({ connections }) => connections.flatMap(connectionProblems),
});

// ---------- checking a connection ----------

/** Why a path may not be used (null when it may): it starts with one /, and has no dot segments or encoded tricks. */
export function pathProblem(path) {
  const p = String(path ?? "");
  if (!p.startsWith("/") || p.startsWith("//")) return "a path starts with a single /";
  if (/[\s\\\u0000-\u001f\u007f]/.test(p)) return "a path has no spaces, backslashes or control characters";
  if (/[?#]/.test(p)) return "a path has no ? or #";
  if (/%(2e|2f|5c|00)/i.test(p)) return "a path has no encoded dots or slashes";
  if (/%(?![0-9a-f]{2})/i.test(p)) return "a path has no stray %";
  if (p.split("/").some((part) => part === ".." || part === ".")) return "a path has no . or .. parts";
  return null;
}

/** A connection's address, when it is a valid one: { url, localhost }. */
function addressOf(baseUrl) {
  let url;
  try {
    url = new URL(String(baseUrl ?? "").trim());
  } catch {
    return null;
  }
  return { url, localhost: url.hostname.toLowerCase() === "localhost" };
}

/** What stops a connection from being saved, in plain words (Admin › Connections says the same before saving). */
export function connectionProblems(c) {
  const out = [];
  const name = c.name || c.id || "A connection";
  if (!SLUG.test(String(c.id ?? ""))) out.push(`${name}: its ID is lower-case letters, digits and hyphens, starting with a letter (2 to 40)`);
  const address = addressOf(c.baseUrl);
  if (!String(c.baseUrl ?? "").trim()) out.push(`${name}: enter its address (https://…)`);
  else if (!address) out.push(`${name}: “${clip(c.baseUrl, 60)}” is not a web address`);
  else {
    const { url, localhost } = address;
    if (url.protocol === "http:" && !localhost) out.push(`${name}: the address must start with https:// (http:// only for localhost)`);
    else if (url.protocol !== "https:" && url.protocol !== "http:") out.push(`${name}: the address must start with https://`);
    if (url.username || url.password) out.push(`${name}: the address may not hold a user name or password: choose how it signs in instead`);
    if (url.search || url.hash) out.push(`${name}: the address ends with its path (no ? or #): a call adds its own query`);
    if (pathProblem(url.pathname)) out.push(`${name}: the address's path: ${pathProblem(url.pathname)}`);
    if (localhost && Number(url.port || (url.protocol === "https:" ? 443 : 80)) === Number(config.port)) out.push(`${name}: that is this app's own address, which is not a connection`);
  }
  if (!Object.hasOwn(AUTH_NEEDS, c.auth)) out.push(`${name}: choose how it signs in`);
  for (const need of AUTH_NEEDS[c.auth] ?? []) {
    if (!String(c[need] ?? "").trim()) out.push(`${name}: ${{ headerName: "the API key's header", secretVar: "the environment variable holding its secret", userName: "the user name", scope: "the token's scope", tenantId: "the tenant", clientId: "the app registration's client ID" }[need]} is needed for ${AUTH_LABEL[c.auth].toLowerCase()}`);
  }
  if ((AUTH_NEEDS[c.auth] ?? []).includes("secretVar") && c.secretVar && !ENV_VAR.test(c.secretVar)) out.push(`${name}: the secret's environment variable is named ${SECRET_PREFIX}… in capitals (letters, digits and _), so a connection never reads the app's own keys`);
  if (c.auth === "api-key" && c.headerName && !TOKEN.test(c.headerName)) out.push(`${name}: “${clip(c.headerName, 40)}” is not a header name`);
  if (c.auth === "basic" && String(c.userName ?? "").includes(":")) out.push(`${name}: the user name has no colon`);
  if (c.auth === "api-key" && c.headerName && (RESERVED.has(lower(c.headerName)) || /^(cookie|set-cookie)$/i.test(c.headerName))) out.push(`${name}: the key can't go in the “${c.headerName}” header`);
  if (c.auth === "client-credentials") {
    if (c.clientId && !GUID.test(c.clientId)) out.push(`${name}: the client ID is a GUID (Microsoft Entra ID › App registrations)`);
    if (c.tenantId && !TENANT.test(c.tenantId)) out.push(`${name}: the tenant is its ID (a GUID) or its domain`);
  }
  if (["managed-identity", "client-credentials"].includes(c.auth) && c.scope && !/^[^\s]{3,300}$/.test(c.scope)) out.push(`${name}: the scope has no spaces (for example api://…/.default)`);
  for (const h of c.headers ?? []) {
    const header = h.split(":")[0].trim();
    if (!HEADER_LINE.test(h)) out.push(`${name}: “${clip(h, 60)}” is not a header (Name: value)`);
    else if (RESERVED.has(lower(header))) out.push(`${name}: the “${header}” header is set by HTTP itself`);
    else if (SECRET_HEADER.test(header)) out.push(`${name}: the “${header}” header looks like a secret: keep it in the deployment and choose how the connection signs in`);
  }
  if (!c.methods?.length) out.push(`${name}: allow at least one method`);
  for (const m of c.methods ?? []) if (!METHODS.includes(m)) out.push(`${name}: ${clip(m, 10)} is not a method a connection uses`);
  for (const p of c.paths ?? []) if (pathProblem(p) || !PATH_PREFIX.test(p)) out.push(`${name}: allowed path “${clip(p, 60)}”: ${pathProblem(p) ?? "at most 200 characters"}`);
  if (c.testPath && pathProblem(c.testPath)) out.push(`${name}: the test path: ${pathProblem(c.testPath)}`);
  return out;
}

/** The secrets a connection reads, whether each is set, and where from (the app's Key Vault or the deployment). */
export const secretsOf = (c) => ((AUTH_NEEDS[c.auth] ?? []).includes("secretVar") && c.secretVar ? [{ name: c.secretVar, present: Boolean(secretValue(c.secretVar)), source: secretSource(c.secretVar) }] : []);

/** Whether some CONNECTION_… secrets are set, and where from (Admin's form, as a name is typed); other names are ignored. */
export const variablesPresent = (names) =>
  [...new Set((names ?? []).map((n) => String(n ?? "").trim()).filter((n) => ENV_VAR.test(n)))].slice(0, 10).map((name) => ({ name, present: Boolean(secretValue(name)), source: secretSource(name) }));

// ---------- the addresses a call may reach ----------

/** An IPv6 address as its eight 16-bit words, or null. */
function ipv6Words(address) {
  let a = address;
  let tail = [];
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(a);
  if (v4) {
    if (!net.isIPv4(v4[1])) return null;
    const [w, x, y, z] = v4[1].split(".").map(Number);
    tail = [(w << 8) | x, (y << 8) | z];
    a = a.slice(0, -v4[1].length);
    if (a.endsWith(":") && !a.endsWith("::")) a = a.slice(0, -1);
  }
  const [head, rest] = a.split("::");
  const part = (s) => (s ? s.split(":").filter((x) => x !== "").map((x) => parseInt(x, 16)) : []);
  const left = part(head);
  const right = [...part(rest), ...tail];
  const fill = 8 - left.length - right.length;
  if (a.includes("::") ? fill < 0 : fill !== 0) return null;
  const words = [...left, ...Array(Math.max(0, fill)).fill(0), ...right];
  return words.length === 8 && words.every((w) => Number.isInteger(w) && w >= 0 && w <= 0xffff) ? words : null;
}

const v4Of = (hi, lo) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;

/**
 * Why a call may not reach this address (null when it may): this machine (unless the connection's address is localhost),
 * the unspecified, link-local and multicast ranges and the cloud's metadata addresses always; a private network
 * (10/8, 172.16/12, 192.168/16, 100.64/10, fc00::/7) unless the connection allows it.
 */
export function addressVerdict(ip, { privateAllowed = false, loopbackAllowed = false } = {}) {
  const a = lower(ip).replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  if (net.isIPv4(a)) {
    const [x, y] = a.split(".").map(Number);
    if (x === 127) return loopbackAllowed ? null : "this machine's own address (loopback)";
    if (x === 0) return "an unspecified address (0.0.0.0/8)";
    if (x === 169 && y === 254) return "a link-local address (169.254.0.0/16, where the cloud's metadata services answer)";
    if (a === "168.63.129.16") return "the Azure platform's own address (168.63.129.16)";
    if (x >= 224) return "a multicast or reserved address";
    if (x === 10 || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168) || (x === 100 && y >= 64 && y <= 127)) return privateAllowed ? null : "a private network address (this connection does not allow private addresses)";
    return null;
  }
  if (!net.isIPv6(a)) return "not an IP address";
  const w = ipv6Words(a);
  if (!w) return "not an IP address";
  if (w.every((x) => x === 0)) return "an unspecified address (::)";
  if (w.slice(0, 7).every((x) => x === 0) && w[7] === 1) return loopbackAllowed ? null : "this machine's own address (loopback)";
  // IPv4 inside IPv6 (mapped, compatible, NAT64 and 6to4) is judged as that IPv4 address.
  if (w.slice(0, 5).every((x) => x === 0) && (w[5] === 0xffff || w[5] === 0)) return addressVerdict(v4Of(w[6], w[7]), { privateAllowed, loopbackAllowed });
  if (w[0] === 0x64 && w[1] === 0xff9b && w.slice(2, 6).every((x) => x === 0)) return addressVerdict(v4Of(w[6], w[7]), { privateAllowed, loopbackAllowed });
  if (w[0] === 0x2002) return addressVerdict(v4Of(w[1], w[2]), { privateAllowed, loopbackAllowed });
  if ((w[0] & 0xffc0) === 0xfe80) return "a link-local address (fe80::/10)";
  if ((w[0] & 0xff00) === 0xff00) return "a multicast address";
  if ((w[0] & 0xfe00) === 0xfc00) return privateAllowed ? null : "a private network address (fc00::/7; this connection does not allow private addresses)";
  return null;
}

// The tests resolve names and fetch tokens without the network.
const lookupHost = (hostname) => dns.promises.lookup(hostname, { all: true, order: "ipv4first" });
let resolveHost = lookupHost;
let tokenOf = (scope) => getToken(scope);
let credentialOf = (tenantId, clientId, secret) => new ClientSecretCredential(tenantId, clientId, secret);

/** Resolves the host and connects only to an address the connection may reach (checked on every connection: no rebinding). */
const guardedLookup = (verdictOf) => (hostname, options, callback) => {
  resolveHost(hostname).then(
    (found) => {
      const addresses = (Array.isArray(found) ? found : [found]).filter((x) => x?.address).map((x) => ({ address: x.address, family: x.family ?? (net.isIPv6(x.address) ? 6 : 4) }));
      if (!addresses.length) return callback(fail(502, `${hostname} could not be found`, { code: "ENOTFOUND" }));
      const refused = addresses.map((x) => verdictOf(x.address)).find(Boolean);
      if (refused) return callback(fail(403, `Refused: ${hostname} points to ${refused}`, { code: "EADDRREFUSED", refused: true }));
      if (options?.all) return callback(null, addresses);
      callback(null, addresses[0].address, addresses[0].family);
    },
    (error) => callback(fail(502, `${hostname} could not be found (${clip(error.code ?? error.message, 60)})`, { code: error.code ?? "ENOTFOUND" })),
  );
};

// ---------- signing in ----------

const credentials = new Map();

function secretOf(c) {
  const value = secretValue(c.secretVar);
  if (!value) throw fail(503, `“${c.name}” needs its secret ${c.secretVar}, which is not set in the app (Admin › Connections, kept in Key Vault) or in the deployment`, { missing: c.secretVar });
  return value;
}

/** The sign-in header a connection needs now: from its secret, or a token for the app's own identity or its app registration. */
async function authHeaders(c) {
  if (c.auth === "api-key") return { [c.headerName]: secretOf(c) };
  if (c.auth === "bearer") return { Authorization: `Bearer ${secretOf(c)}` };
  if (c.auth === "basic") return { Authorization: `Basic ${Buffer.from(`${c.userName}:${secretOf(c)}`).toString("base64")}` };
  if (c.auth === "managed-identity") {
    try {
      return { Authorization: `Bearer ${await tokenOf(c.scope)}` };
    } catch (error) {
      throw fail(502, `The app's identity could not get a token for ${c.scope}: ${clip(error.message, 200)}`);
    }
  }
  if (c.auth === "client-credentials") {
    const secret = secretOf(c);
    const key = `${c.tenantId}|${c.clientId}|${c.secretVar}|${secret.length}|${secret.slice(-4)}`;
    if (!credentials.has(key)) credentials.set(key, credentialOf(c.tenantId, c.clientId, secret));
    try {
      const token = await credentials.get(key).getToken(c.scope);
      return { Authorization: `Bearer ${token.token}` };
    } catch (error) {
      credentials.delete(key);
      throw fail(502, `Microsoft Entra ID did not give “${c.name}” a token for ${c.scope}: ${clip(error.message, 200)}`);
    }
  }
  return {};
}

// ---------- the connections ----------

const stats = new Map();

/** Every connection as saved (Admin › Connections). */
export const connections = () => connectionSettings.get().connections;

/** A connection by its ID or its name, or null. */
export function connectionOf(idOrName) {
  const key = lower(idOrName);
  return key ? (connections().find((c) => c.id === key) ?? connections().find((c) => lower(c.name) === key) ?? null) : null;
}

/** Whether a connection can be called now: on, valid, and its secret set; else why not. */
export function readiness(c) {
  if (!c.enabled) return { ready: false, state: "off", detail: "Switched off (Admin › Connections)" };
  const problems = connectionProblems(c);
  if (problems.length) return { ready: false, state: "invalid", detail: problems[0] };
  const missing = secretsOf(c).filter((s) => !s.present);
  if (missing.length) return { ready: false, state: "missing-secret", detail: `${missing.map((s) => s.name).join(", ")} is not set: set it in Admin › Connections (kept in Key Vault) or in the deployment` };
  return { ready: true, state: "ready", detail: `${AUTH_LABEL[c.auth]}` };
}

/** Where a connection stands for the people and agents who use it: no secrets, no variable names. */
export function connectionSummary(c) {
  const r = readiness(c);
  let host = null;
  try {
    host = new URL(c.baseUrl).host;
  } catch {
    host = null;
  }
  const detail = { off: "Switched off (Admin › Connections)", invalid: "Not set up correctly yet (Admin › Connections)", "missing-secret": "Its secret is not set yet (Admin › Connections says which)" }[r.state] ?? null;
  return { id: c.id, name: c.name, description: c.description || null, host, methods: c.methods, paths: c.paths.length ? c.paths : null, agents: c.agents, enabled: c.enabled, ready: r.ready, state: r.state, detail };
}

/** Admin › Connections: every connection with its sign-in, its secrets' presence, its problems and its last call. */
export function connectionsView() {
  return {
    connections: connections().map((c) => ({ ...c, ...readiness(c), secrets: secretsOf(c), problems: connectionProblems(c), authLabel: AUTH_LABEL[c.auth] ?? c.auth, last: stats.get(c.id) ?? null })),
    authKinds: AUTH_KINDS,
    needs: AUTH_NEEDS,
    methods: METHODS,
    secretPrefix: SECRET_PREFIX,
    maxResponseKb: MAX_RESPONSE_BYTES / 1024,
  };
}

// ---------- calling ----------

/** The query a call gives (an object, or a path's own ?a=b), as pairs. */
function queryPairs(query, fromPath) {
  const pairs = [...new URLSearchParams(fromPath ?? "")];
  if (query && typeof query === "object" && !Array.isArray(query)) {
    for (const [k, v] of Object.entries(query).slice(0, 30)) {
      for (const item of Array.isArray(v) ? v.slice(0, 20) : [v]) if (item !== undefined && item !== null) pairs.push([clip(k, 100), clip(typeof item === "object" ? JSON.stringify(item) : item, 1000)]);
    }
  } else if (query !== undefined && query !== null && query !== "") throw fail(400, "The query is a set of names and values");
  if (pairs.length > 40) throw fail(400, "At most 40 query values");
  return pairs.filter(([k]) => k);
}

/** Whether a path (relative to the connection's address) is within its allowed paths. */
function pathAllowed(c, path) {
  if (!c.paths.length) return true;
  return c.paths.some((prefix) => path === prefix || path.startsWith(prefix.endsWith("/") ? prefix : `${prefix}/`) || (prefix.endsWith("/") && path === prefix.slice(0, -1)));
}

/** The address a call goes to: the path joined to the connection's own address, never anywhere else. */
export function targetOf(c, path = "", query = null) {
  const raw = String(path ?? "").trim();
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith("//")) throw fail(400, "Give a path under the connection's address (such as /tickets/42), not a whole address");
  const [pathPart, queryPart = ""] = raw.split(/\?(.*)/s);
  const rel = pathPart === "" ? "/" : pathPart;
  const problem = pathProblem(rel);
  if (problem) throw fail(400, `The path “${clip(rel, 80)}”: ${problem}`);
  if (queryPart.includes("#") || pathPart.includes("#")) throw fail(400, "A path has no #");
  if (!pathAllowed(c, rel)) throw fail(403, `“${c.name}” allows only ${c.paths.join(", ")} (Admin › Connections)`);
  const base = new URL(c.baseUrl);
  const basePath = base.pathname.endsWith("/") ? base.pathname : `${base.pathname}/`;
  const url = new URL(base.origin);
  url.pathname = rel === "/" && !raw ? base.pathname : `${basePath}${rel.replace(/^\/+/, "")}`;
  for (const [k, v] of queryPairs(query, queryPart)) url.searchParams.append(k, v);
  // The address never leaves the connection's own host, nor its path.
  if (url.origin !== base.origin || !(url.pathname === base.pathname || url.pathname.startsWith(basePath))) throw fail(403, "Refused: the path leads outside the connection's address");
  return url;
}

/** The headers of a call: the connection's defaults, the caller's (no secrets, nothing HTTP sets) and its sign-in. */
function callHeaders(c, given) {
  const out = {};
  for (const line of c.headers) {
    const at = line.indexOf(":");
    out[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  if (given !== undefined && given !== null && (typeof given !== "object" || Array.isArray(given))) throw fail(400, "The headers are a set of names and values");
  const entries = Object.entries(given ?? {});
  if (entries.length > 20) throw fail(400, "At most 20 headers");
  for (const [name, value] of entries) {
    if (!TOKEN.test(name)) throw fail(400, `“${clip(name, 40)}” is not a header name`);
    if (RESERVED.has(lower(name)) || SECRET_HEADER.test(name) || (c.auth === "api-key" && lower(name) === lower(c.headerName))) throw fail(403, `The “${name}” header is the connection's own: it can't be set by a call`);
    const v = String(value ?? "");
    if (/[\r\n\u0000]/.test(v) || v.length > 1000) throw fail(400, `The “${name}” header's value is not valid`);
    out[name] = v;
  }
  return out;
}

/** What a call sends: JSON for an object or a list, text for words; nothing for GET. */
function bodyOf(method, body, headers) {
  if (body === undefined || body === null || body === "") return null;
  if (method === "GET") throw fail(400, "A GET call sends no body");
  const isText = typeof body === "string";
  const buffer = Buffer.from(isText ? body : JSON.stringify(body), "utf8");
  if (buffer.length > MAX_REQUEST_BYTES) throw fail(400, `The body is larger than ${MAX_REQUEST_BYTES / 1024} KB`);
  if (!Object.keys(headers).some((h) => lower(h) === "content-type")) headers["Content-Type"] = isText ? "text/plain; charset=utf-8" : "application/json";
  return buffer;
}

function record(c, entry) {
  const before = stats.get(c.id);
  stats.set(c.id, { at: new Date().toISOString(), status: entry.status ?? null, ok: Boolean(entry.ok), detail: clip(entry.detail, 200) || null, calls: (before?.calls ?? 0) + 1 });
}

/**
 * Checks a call before anything is sent: the connection is on and open to the caller, the method and path allowed, the
 * secret set. Returns { c, method, url } (the practice runs stop here).
 */
export function prepareCall(idOrConnection, { method = "GET", path = "", query = null } = {}, ctx = {}) {
  const c = typeof idOrConnection === "object" && idOrConnection ? idOrConnection : connectionOf(idOrConnection);
  if (!c) throw fail(400, `There is no connection “${clip(idOrConnection, 60)}” (Admin › Connections)`);
  if (!c.enabled && !ctx.test) throw fail(503, `“${c.name}” is switched off (Admin › Connections)`);
  if (ctx.agent && !c.agents) throw fail(403, `“${c.name}” is not open to AI agents (Admin › Connections › AI agents may use it)`);
  const problems = connectionProblems(c);
  if (problems.length) throw fail(503, `“${c.name}” is not set up correctly: ${problems[0]}`);
  const verb = String(method || "GET").toUpperCase();
  if (!METHODS.includes(verb)) throw fail(400, `${clip(method, 10)} is not a method a connection uses (${METHODS.join(", ")})`);
  if (!c.methods.includes(verb) && !ctx.test) throw fail(403, `“${c.name}” allows ${c.methods.join(", ")} only (Admin › Connections)`);
  const url = targetOf(c, path, query);
  for (const s of secretsOf(c)) if (!s.present) secretOf(c);
  return { c, method: verb, url };
}

/**
 * Calls a connection: `request` { method, path, query, headers, body }; `ctx` { agent (an AI agent calls: the connection
 * must be open to agents), test (Admin's Test: any method allowed, a switched-off connection too) }. Returns { connection,
 * method, path, status, ok, ms, headers, json | text, bytes, clipped }; throws with a status (400, 403, 502, 503, 504)
 * and words a person reads when it is refused or does not answer. Every call (and every refusal) is in the audit log.
 */
export async function callConnection(idOrConnection, request = {}, ctx = {}) {
  const started = Date.now();
  try {
    const out = await callOnce(idOrConnection, request, ctx);
    auditCall(idOrConnection, request, ctx, { out, ms: out.ms });
    return out;
  } catch (error) {
    auditCall(idOrConnection, request, ctx, { error, ms: Date.now() - started });
    throw error;
  }
}

/** A call to an outside system in the audit log: the connection, method, host and path (never its query, body or answer). */
function auditCall(idOrConnection, request, ctx, { out = null, error = null, ms = null }) {
  const c = typeof idOrConnection === "object" && idOrConnection ? idOrConnection : connectionOf(idOrConnection);
  const method = out?.method ?? (String(request.method || "GET").toUpperCase().slice(0, 10) || "GET");
  const path = String(out?.path ?? request.path ?? "").split(/[?#]/)[0].slice(0, 200) || "/";
  const host = addressOf(c?.baseUrl)?.url.host ?? null;
  const name = c?.name ?? clip(idOrConnection, 60);
  const refused = Boolean(error && (error.status === 403 || error.refused));
  auditLog.record({
    category: "integration",
    action: out?.ok ? `Called ${name}` : refused ? `Refused a call to ${name}` : `A call to ${name} failed`,
    outcome: out?.ok ? "success" : refused ? "denied" : "failure",
    actor: ctx.agent ? { kind: "agent", name: AGENTS[ctx.agent]?.name ?? ctx.agent, id: ctx.agent } : undefined,
    target: `${method} ${host ?? ""}${path}`,
    detail: [out ? `HTTP ${out.status}${out.redirected ? " (a redirect, not followed)" : ""}` : clip(error?.message, 240), ms != null ? `${ms} ms` : null, ctx.test ? "Admin's test" : null].filter(Boolean).join(" · "),
    source: "connections",
    data: { connection: c?.id ?? clip(idOrConnection, 60), method, host, path, status: out?.status ?? error?.status ?? null, ms, test: Boolean(ctx.test) || null },
  });
}

async function callOnce(idOrConnection, request = {}, ctx = {}) {
  const { c, method, url } = prepareCall(idOrConnection, request, ctx);
  const headers = callHeaders(c, request.headers);
  const body = bodyOf(method, request.body, headers);
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const allowed = { privateAllowed: Boolean(c.privateNetwork), loopbackAllowed: lower(host) === "localhost" };
  const verdictOf = (address) => addressVerdict(address, allowed);
  if (net.isIP(host) && verdictOf(host)) {
    const error = fail(403, `Refused: ${host} is ${verdictOf(host)}`, { refused: true });
    record(c, { ok: false, detail: error.message });
    throw error;
  }
  Object.assign(headers, await authHeaders(c));
  if (!Object.keys(headers).some((h) => lower(h) === "accept")) headers.Accept = "application/json, text/plain;q=0.9, */*;q=0.5";
  // Many APIs (GitHub, API Management policies, some gateways) refuse a request without one.
  if (!Object.keys(headers).some((h) => lower(h) === "user-agent")) headers["User-Agent"] = "AI-Workforce-Connections/1.0";
  if (body) headers["Content-Length"] = String(body.length);
  const started = Date.now();
  const timeoutMs = Math.min(60, Math.max(1, Number(c.timeoutSeconds) || 15)) * 1000;
  try {
    const answer = await send(url, { method, headers, body, timeoutMs, lookup: guardedLookup(verdictOf) });
    const out = { connection: c.id, method, path: `${url.pathname}${url.search}`, ms: Date.now() - started, ...answer };
    record(c, { ok: out.ok, status: out.status, detail: `${method} ${url.pathname} · HTTP ${out.status}` });
    return out;
  } catch (error) {
    record(c, { ok: false, detail: error.message });
    throw error.status ? error : fail(502, `“${c.name}” could not be reached: ${clip(error.code ?? error.message, 200)}`);
  }
}

/** One request with node's HTTP client: no redirects followed, no pooled sockets, the answer read up to its cap. */
function send(url, { method, headers, body, timeoutMs, lookup }) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    const lib = url.protocol === "https:" ? https : http;
    const req = lib.request(url, { method, headers, lookup, agent: false, timeout: timeoutMs }, (res) => {
      const chunks = [];
      let size = 0;
      let clipped = false;
      const finish = () => {
        const buffer = Buffer.concat(chunks);
        const type = String(res.headers["content-type"] ?? "").toLowerCase();
        const shown = Object.fromEntries(SAFE_HEADERS.filter((h) => res.headers[h] !== undefined).map((h) => [h, clip(res.headers[h], 300)]));
        const text = buffer.toString("utf8");
        let json;
        if (!clipped && /[/+]json\b/.test(type)) {
          try {
            json = JSON.parse(text);
          } catch {
            json = undefined;
          }
        }
        const status = res.statusCode ?? 0;
        done(resolve, { status, ok: status >= 200 && status < 300, redirected: status >= 300 && status < 400 ? (shown.location ?? true) : null, headers: shown, ...(json !== undefined ? { json } : { text }), bytes: buffer.length, clipped });
      };
      res.on("data", (chunk) => {
        if (clipped) return;
        size += chunk.length;
        if (size > MAX_RESPONSE_BYTES) {
          chunks.push(chunk.subarray(0, chunk.length - (size - MAX_RESPONSE_BYTES)));
          clipped = true;
          finish();
          res.destroy();
          return;
        }
        chunks.push(chunk);
      });
      res.on("end", finish);
      res.on("error", (error) => done(reject, error));
    });
    const timer = setTimeout(() => req.destroy(fail(504, `No answer within ${Math.round(timeoutMs / 1000)} s`)), timeoutMs);
    timer.unref?.();
    req.on("timeout", () => req.destroy(fail(504, `No answer within ${Math.round(timeoutMs / 1000)} s`)));
    req.on("error", (error) => done(reject, error));
    if (body) req.write(body);
    req.end();
  });
}

/** Why a test's answer was not a success, in words: a connection with no sign-in is not "refused a sign-in". */
function refusalOf(c, status) {
  if (status === 404) return ": nothing at that path";
  if (status !== 401 && status !== 403) return "";
  if (c.auth !== "none") return ": the sign-in was refused";
  return status === 401 ? ": it asks for a sign-in (choose how the app signs in)" : ": the system refused the request";
}

/**
 * Admin's Test: GET the connection's test path (or its address), with its sign-in, whatever its methods and even while it
 * is off; `draft` tests a connection as it would be saved. Never throws: { ok, status, ms, detail, preview, headers }.
 */
export async function testConnection(id, draft = null) {
  const c = draft && typeof draft === "object" && !Array.isArray(draft) ? draftOf(draft) : connectionOf(id);
  if (!c) return { ok: false, status: null, detail: `There is no connection “${clip(id, 60)}” (Admin › Connections)` };
  const started = Date.now();
  try {
    const out = await callConnection(c, { method: "GET", path: c.testPath || "" }, { test: true });
    const preview = out.json !== undefined ? JSON.stringify(out.json, null, 1).slice(0, 2_000) : String(out.text ?? "").slice(0, 2_000);
    const detail = out.ok
      ? `Answered HTTP ${out.status} in ${out.ms} ms`
      : out.redirected
        ? `Answered HTTP ${out.status}: a redirect to ${out.redirected === true ? "another address" : out.redirected}, which calls never follow`
        : `Answered HTTP ${out.status}${refusalOf(c, out.status)}`;
    return { ok: out.ok, status: out.status, ms: out.ms, path: out.path, detail, headers: out.headers, preview, bytes: out.bytes, clipped: out.clipped };
  } catch (error) {
    return { ok: false, status: null, ms: Date.now() - started, detail: error.message, refused: Boolean(error.refused || error.status === 403), missing: error.missing ?? null };
  }
}

/** A new connection's settings (the code's defaults). */
export function defaultsOfConnection() {
  return Object.fromEntries(settings.group("connections").fields[0].fields.map((f) => [f.key, structuredClone(f.default)]));
}

/** A connection as Admin's form has it before it is saved, in the saved form's shape (its problems are checked when used). */
export function draftOf(input) {
  const d = defaultsOfConnection();
  const text = (v, max) => (typeof v === "string" ? clip(v, max) : "");
  const list = (v, max = 20) => (Array.isArray(v) ? v.map((x) => clip(x, 400)).filter(Boolean).slice(0, max) : []);
  const methods = list(input.methods).map((m) => m.toUpperCase()).filter((m) => METHODS.includes(m));
  return {
    ...d,
    id: text(input.id, 40) || d.id,
    name: text(input.name, 80) || d.name,
    description: text(input.description, 300),
    baseUrl: text(input.baseUrl, 300),
    auth: Object.hasOwn(AUTH_NEEDS, input.auth) ? input.auth : "none",
    headerName: text(input.headerName, 64),
    secretVar: text(input.secretVar, 120),
    userName: text(input.userName, 120),
    scope: text(input.scope, 300),
    tenantId: text(input.tenantId, 120),
    clientId: text(input.clientId, 64),
    headers: list(input.headers),
    methods: methods.length ? [...new Set(methods)] : d.methods,
    paths: list(input.paths),
    testPath: text(input.testPath, 200),
    timeoutSeconds: Math.min(60, Math.max(1, Math.round(Number(input.timeoutSeconds) || d.timeoutSeconds))),
    agents: input.agents === true,
    privateNetwork: input.privateNetwork === true,
    enabled: input.enabled !== false,
  };
}

/** The tests: names resolved, tokens and app registrations' credentials made without the network; the counts emptied. */
export const connectionsForTests = {
  useResolver(fn) {
    resolveHost = fn ?? lookupHost;
  },
  useTokens(fn) {
    tokenOf = fn ?? ((scope) => getToken(scope));
  },
  useCredentials(fn) {
    credentialOf = fn ?? ((tenantId, clientId, secret) => new ClientSecretCredential(tenantId, clientId, secret));
    credentials.clear();
  },
  reset() {
    stats.clear();
    credentials.clear();
  },
};
