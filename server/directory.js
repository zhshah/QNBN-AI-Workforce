import { EventEmitter } from "node:events";
import path from "node:path";
import { config } from "./config.js";
import { auditLog } from "./audit-log.js";
import { getToken } from "./azure.js";
import { isDemoTenant } from "./demo-tenant.js";
import { readJson, writeJson, writeQueue } from "./store.js";

/**
 * The organisation's people from Microsoft Entra ID: users and groups (with their members) read from Microsoft Graph.
 * The image carries a snapshot (server/private, never committed); "Sync now" reads the directory live with the app's
 * identity and keeps that copy in data/. The newer of the two is the one in use.
 */

// DIRECTORY_SNAPSHOT_FILE and DIRECTORY_FILE: other files for the bundled snapshot and the live copy (the tests' own).
const SNAPSHOT_FILE = process.env.DIRECTORY_SNAPSHOT_FILE || path.join(import.meta.dirname, "private", "entra-snapshot.json");
const LIVE_FILE = process.env.DIRECTORY_FILE || path.join(import.meta.dirname, "..", "data", "entra-directory.json");
const GRAPH = "https://graph.microsoft.com/v1.0";
const GRAPH_SCOPE = "https://graph.microsoft.com/.default";
// Microsoft Graph by its app ID: the same API, with a token Azure caches apart from the one above (see #via).
const GRAPH_APP_SCOPE = "00000003-0000-0000-c000-000000000000/.default";
const USER_FIELDS = "id,displayName,userPrincipalName,mail,jobTitle,department,accountEnabled,userType";
const GROUP_FIELDS = "id,displayName,description,mail,securityEnabled,mailEnabled,groupTypes";
export const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// What the app's managed identity needs to read the directory itself (application permissions, admin consent).
export const GRAPH_PERMISSIONS = ["User.Read.All", "GroupMember.Read.All"];

const text = (value, max) => (typeof value === "string" ? value.slice(0, max) : null);
const user = (u) => ({
  id: u.id,
  displayName: text(u.displayName, 120) ?? u.userPrincipalName,
  userPrincipalName: text(u.userPrincipalName, 200),
  mail: text(u.mail, 200),
  jobTitle: text(u.jobTitle, 120),
  department: text(u.department, 120),
  accountEnabled: u.accountEnabled !== false,
  userType: u.userType === "Guest" ? "Guest" : "Member",
});

class GraphError extends Error {
  constructor(status, code, message, what) {
    super(message);
    Object.assign(this, { status, code, what });
  }
}

async function graph(token, url) {
  const response = await fetch(url.startsWith("http") ? url : `${GRAPH}${url}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new GraphError(response.status, body.error?.code ?? null, body.error?.message ?? `HTTP ${response.status}`, url);
  }
  return response.json();
}

async function all(token, url) {
  const items = [];
  for (let next = url; next; ) {
    const page = await graph(token, next);
    items.push(...(page.value ?? []));
    next = page["@odata.nextLink"] ?? null;
    if (items.length > 20_000) break;
  }
  return items;
}

/** Reads users, groups and memberships from Microsoft Graph with the given token. */
export async function readDirectory(token) {
  const users = (await all(token, `/users?$select=${USER_FIELDS}&$top=999`)).map(user);
  const groups = await all(token, `/groups?$select=${GROUP_FIELDS}&$top=999`);
  const known = new Set(users.map((u) => u.id));
  const withMembers = [];
  for (let i = 0; i < groups.length; i += 4) {
    const batch = await Promise.all(
      groups.slice(i, i + 4).map(async (g) => {
        const members = await all(token, `/groups/${g.id}/members?$select=id&$top=999`).catch((error) => {
          throw Object.assign(error, { what: "group members" });
        });
        const memberIds = members.filter((m) => m["@odata.type"] === "#microsoft.graph.user" && known.has(m.id)).map((m) => m.id);
        return {
          id: g.id,
          displayName: text(g.displayName, 160) ?? g.id,
          description: text(g.description, 300),
          mail: text(g.mail, 200),
          securityEnabled: g.securityEnabled === true,
          kind: (g.groupTypes ?? []).includes("Unified") ? "Microsoft 365" : g.securityEnabled ? "Security" : "Distribution",
          memberIds,
          otherMembers: members.length - memberIds.length,
        };
      }),
    );
    withMembers.push(...batch);
  }
  let organisation = null;
  try {
    const org = (await graph(token, "/organization?$select=id,displayName,verifiedDomains")).value?.[0];
    if (org) organisation = { name: text(org.displayName, 120), domain: org.verifiedDomains?.find((d) => d.isDefault)?.name ?? null };
  } catch {
    // The organisation's name is a nicety: reading users and groups is what matters.
  }
  return { users: users.sort((a, b) => a.displayName.localeCompare(b.displayName)), groups: withMembers.sort((a, b) => a.displayName.localeCompare(b.displayName)), organisation };
}

const refused = (error) => error instanceof GraphError && [401, 403].includes(error.status);

/** When a token expires: Azure then issues the identity a new one, carrying the permissions it holds by then. */
function expiryOf(token) {
  try {
    const { exp } = JSON.parse(Buffer.from(String(token).split(".")[1], "base64url").toString());
    return Number.isFinite(exp) ? new Date(exp * 1000) : null;
  } catch {
    return null;
  }
}

/** Says, in plain words, which Microsoft Graph permission the app's identity is missing (`token`: the one refused). */
function explain(error, token) {
  if (refused(error)) {
    const missing = error.what === "group members" || /\/groups/.test(error.what ?? "") ? ["GroupMember.Read.All"] : GRAPH_PERMISSIONS;
    const until = expiryOf(token);
    const stale = until ? ` Already granted? The identity's current token predates the grant and lasts until ${until.toLocaleString("en-GB", { timeZone: config.hotel.timeZone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}.` : "";
    return {
      message: `Microsoft Graph refused the app's identity (${error.code ?? `HTTP ${error.status}`}): its managed identity needs the application permission${missing.length > 1 ? "s" : ""} ${missing.join(" and ")} with admin consent. A Global Administrator runs scripts/graph-directory-grant.ps1 once: it grants them and syncs at once.${stale} Until then the directory comes from the snapshot.`,
      missing,
    };
  }
  return { message: `Microsoft Graph could not be reached: ${String(error.message).slice(0, 200)}`, missing: [] };
}

class Directory extends EventEmitter {
  #data = { users: [], groups: [], source: "none", syncedAt: null, syncedBy: null, organisation: null };
  #byId = new Map();
  #groupsOf = new Map();
  #write = writeQueue(LIVE_FILE, "directory");
  // Which name of Microsoft Graph the app asks its token for. Azure keeps a managed identity's token for a resource for
  // up to a day, so a permission granted after it was issued is missing from it (and the app's mail keeps that token in
  // use). Graph's app ID names the same API, with a token Azure caches apart: a fresh sync, asked for only right after a
  // grant (so that token is never cached without the permissions), reads with it, and later syncs keep to it.
  #via = "url";
  // The hourly automatic sync, once started ({ everyMs, nextAt }).
  #auto = null;
  lastAttempt = null;
  syncing = false;

  async load() {
    // The bundled snapshot is the demo tenant's directory: a customer's own deployment reads its own from Microsoft Graph.
    const bundled = !process.env.DIRECTORY_SNAPSHOT_FILE;
    const [snapshot, live] = await Promise.all([bundled && !isDemoTenant() ? null : readJson(SNAPSHOT_FILE), readJson(LIVE_FILE)]);
    const usable = [snapshot, live].filter((d) => d?.version === 1 && Array.isArray(d.users));
    const newest = usable.sort((a, b) => String(b.syncedAt).localeCompare(String(a.syncedAt)))[0];
    if (newest) this.#use(newest);
    else console.log("[access] no Microsoft Entra ID snapshot (server/private/entra-snapshot.json): the directory is empty until Sync now");
    if (live?.via === "app-id") this.#via = "app-id";
  }

  #use(data) {
    this.#data = { organisation: null, ...data };
    this.#byId = new Map([...data.users, ...data.groups].map((x) => [x.id, x]));
    this.#groupsOf = new Map();
    for (const g of data.groups) for (const id of g.memberIds ?? []) this.#groupsOf.set(id, [...(this.#groupsOf.get(id) ?? []), g.id]);
  }

  get users() {
    return this.#data.users;
  }

  get groups() {
    return this.#data.groups;
  }

  user(id) {
    const found = this.#byId.get(id);
    return found && "userPrincipalName" in found ? found : null;
  }

  group(id) {
    const found = this.#byId.get(id);
    return found && "memberIds" in found ? found : null;
  }

  principal(type, id) {
    return type === "group" ? this.group(id) : this.user(id);
  }

  byUpn(upn) {
    const key = String(upn ?? "").toLowerCase();
    return key ? (this.#data.users.find((u) => u.userPrincipalName?.toLowerCase() === key || u.mail?.toLowerCase() === key) ?? null) : null;
  }

  /** The groups a user is a direct member of. */
  groupsOf(userId) {
    return (this.#groupsOf.get(userId) ?? []).map((id) => this.group(id)).filter(Boolean);
  }

  /**
   * Colleagues whose name, account, mail, job title or department contains every word of `text`: names that start with
   * the words first. Disabled accounts and guests only when asked for.
   */
  search(text, { limit = 20, guests = false } = {}) {
    const words = String(text ?? "").toLowerCase().split(/\s+/).filter(Boolean).slice(0, 5);
    if (!words.length) return [];
    const scored = [];
    for (const u of this.#data.users) {
      if (u.accountEnabled === false || (!guests && u.userType === "Guest")) continue;
      const hay = [u.displayName, u.userPrincipalName, u.mail, u.jobTitle, u.department].filter(Boolean).join(" ").toLowerCase();
      if (!words.every((w) => hay.includes(w))) continue;
      const name = String(u.displayName ?? "").toLowerCase();
      scored.push({ u, score: name.startsWith(words[0]) ? 0 : name.split(/\s+/).some((p) => p.startsWith(words[0])) ? 1 : 2 });
    }
    return scored.sort((a, b) => a.score - b.score || a.u.displayName.localeCompare(b.u.displayName)).slice(0, limit).map((s) => s.u);
  }

  /**
   * People Microsoft Graph found that this copy doesn't have yet (they joined after the last sync): added at once, so a
   * rule can name them. The next sync reads everyone again.
   */
  async include(found) {
    const fresh = (found ?? []).filter((u) => GUID.test(String(u?.id ?? "")) && u.userPrincipalName && !this.#byId.has(u.id)).map(user);
    if (!fresh.length) return 0;
    const data = { ...this.#data, users: [...this.#data.users, ...fresh].sort((a, b) => a.displayName.localeCompare(b.displayName)) };
    this.#use(data);
    if (data.source === "live") await this.#write(JSON.stringify({ version: 1, ...data }, null, 1));
    return fresh.length;
  }

  status() {
    const { source, syncedAt, syncedBy, organisation } = this.#data;
    return { source, syncedAt, syncedBy, organisation, tenantId: config.tenantId ?? null, users: this.#data.users.length, groups: this.#data.groups.length, lastAttempt: this.lastAttempt, syncing: this.syncing, autoSync: this.#auto ? { everyMinutes: this.#auto.everyMs / 60_000, nextAt: this.#auto.nextAt } : null, graphPermissions: GRAPH_PERMISSIONS, identity: config.hosted ? "the app's managed identity" : "the app's Azure sign-in" };
  }

  /**
   * Keeps users and groups in step with Microsoft Entra ID by itself: the hosted app syncs every hour, the first time a few
   * minutes after it starts. After Graph refused the app's identity it tries every six hours (a grant can come at any
   * time) instead of reporting the same missing permission all day.
   */
  startAutoSync({ everyMs = 60 * 60_000, firstMs = 3 * 60_000, force = false } = {}) {
    if (this.#auto || (!config.hosted && !force)) return;
    const auto = (this.#auto = { everyMs, nextAt: new Date(Date.now() + firstMs).toISOString() });
    const run = async () => {
      auto.nextAt = new Date(Date.now() + everyMs).toISOString();
      const refused = this.lastAttempt && !this.lastAttempt.ok && Date.now() - Date.parse(this.lastAttempt.at) < 6 * 3_600_000;
      if (this.syncing || refused) return;
      const status = await this.sync("Automatic sync (hourly)").catch(() => null);
      // A person's sync is in the audit log from Access management; the hourly one is the platform's own.
      const done = status?.lastAttempt;
      if (done) auditLog.record({ category: "admin", action: done.ok ? "Synced the directory from Microsoft Entra ID" : "The directory sync could not read Microsoft Graph", outcome: done.ok ? "success" : "failure", severity: done.ok ? "info" : "medium", actor: { kind: "system", name: "Directory sync (hourly)" }, target: `${status.users} users · ${status.groups} groups`, detail: String(done.message ?? "").slice(0, 400), source: "directory", data: { users: status.users, groups: status.groups, ok: done.ok, missing: done.missing?.length ? done.missing : null } });
    };
    setTimeout(run, firstMs).unref();
    setInterval(run, everyMs).unref();
  }

  /**
   * Which name of Microsoft Graph the app's identity asks its token for: the one the last successful sync used. Azure
   * keeps a managed identity's token for up to a day, so right after a grant only Graph's app ID gets one that holds it.
   */
  graphScope() {
    return this.#via === "app-id" ? GRAPH_APP_SCOPE : GRAPH_SCOPE;
  }

  /**
   * Reads the directory live from Microsoft Graph with the app's identity; on failure the current copy stays. `fresh`
   * (scripts/graph-directory-grant.ps1, right after it grants the permissions) reads with a token for Graph's app ID.
   */
  async sync(by, { fresh = false } = {}) {
    if (this.syncing) throw Object.assign(new Error("A sync is already running"), { status: 409 });
    this.syncing = true;
    const at = new Date().toISOString();
    const via = fresh ? "app-id" : this.#via;
    let token = null;
    try {
      token = await getToken(via === "app-id" ? GRAPH_APP_SCOPE : GRAPH_SCOPE);
      const read = await readDirectory(token);
      // Reading the organisation's name needs another permission: without it, the name already known stays.
      const data = { version: 1, source: "live", via, syncedAt: new Date().toISOString(), syncedBy: by, ...read, organisation: read.organisation ?? this.#data.organisation };
      await this.#write(JSON.stringify(data, null, 1));
      this.#use(data);
      this.#via = via;
      this.lastAttempt = { at, ok: true, message: `Read ${read.users.length} users and ${read.groups.length} groups from Microsoft Graph`, missing: [] };
      this.emit("change");
      return this.status();
    } catch (error) {
      const { message, missing } = explain(error, token);
      this.lastAttempt = { at, ok: false, message, missing };
      console.warn(`[access] directory sync: ${message}`);
      this.emit("change");
      return this.status();
    } finally {
      this.syncing = false;
    }
  }

  /** Writes the bundled snapshot (a one-off from a developer's machine with the Azure CLI's sign-in). */
  async writeSnapshot(by) {
    const read = await readDirectory(await getToken(GRAPH_SCOPE));
    const data = { version: 1, source: "snapshot", syncedAt: new Date().toISOString(), syncedBy: by, ...read };
    await writeJson(SNAPSHOT_FILE, JSON.stringify(data, null, 1));
    return { users: data.users.length, groups: data.groups.length, file: SNAPSHOT_FILE };
  }
}

export const directory = new Directory();
