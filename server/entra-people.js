import { getToken } from "./azure.js";
import { directory } from "./directory.js";

/**
 * People of Microsoft Entra ID as Microsoft Graph knows them, read with the app's own identity: a signed-in person's
 * job title and photo for the account menu, and every group they belong to (nested groups included), so a role assigned
 * to a group follows Entra within minutes of someone joining or leaving it. It needs the application permissions
 * User.Read.All and GroupMember.Read.All with admin consent (scripts/graph-directory-grant.ps1). Without them the account
 * menu shows initials, and group roles come from the sign-in's groups claim and the synced directory.
 */

const GRAPH = "https://graph.microsoft.com/v1.0";
const PROFILE_MS = 6 * 3_600_000;
const PHOTO_MS = 6 * 3_600_000;
const NO_PHOTO_MS = 3_600_000;
const GROUPS_MS = 10 * 60_000;
// Microsoft Graph refused the app's identity: asked again after this long (a grant can come at any time).
const DENIED_MS = 30 * 60_000;
const MAX_PHOTO_BYTES = 1_000_000;
const MAX_ENTRIES = 5_000;
const ENSURE_MS = 4_000;
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UPN = /^[^\s@"<>(),;:/\\]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

/** The key Graph knows a person by: their object ID, else their account name (a `upn:` identity). */
function keyOf(id) {
  const value = String(id ?? "").replace(/^upn:/, "");
  return GUID.test(value) || UPN.test(value) ? value.toLowerCase() : null;
}

class People {
  #profiles = new Map();
  #photos = new Map();
  #groups = new Map();
  #inflight = new Map();
  #denied = null;
  // Replaced by the tests. The token is for the name of Graph the directory's sync reads with (a grant shows at once).
  fetch = (url, init) => fetch(url, init);
  token = () => getToken(directory.graphScope());

  /** Whether Graph answers the app's identity (null until it has been asked). */
  status() {
    return { denied: this.#isDenied() ? this.#denied : null, cached: { profiles: this.#profiles.size, photos: this.#photos.size, groups: this.#groups.size } };
  }

  #isDenied() {
    return Boolean(this.#denied && Date.now() - this.#denied.at < DENIED_MS);
  }

  #fresh(map, key, ms) {
    const entry = map.get(key);
    return entry && Date.now() - entry.at < (entry.value === null && map === this.#photos ? NO_PHOTO_MS : ms) ? entry : null;
  }

  #remember(map, key, value) {
    if (map.size >= MAX_ENTRIES) map.delete(map.keys().next().value);
    map.set(key, { at: Date.now(), value });
    return value;
  }

  /** One call to Graph at a time per person and kind; a refusal (401/403) pauses every call for a while. */
  #once(kind, key, run) {
    const id = `${kind}:${key}`;
    if (this.#inflight.has(id)) return this.#inflight.get(id);
    const job = run().finally(() => this.#inflight.delete(id));
    this.#inflight.set(id, job);
    return job;
  }

  async #get(path, { binary = false } = {}) {
    const response = await this.fetch(`${GRAPH}${path}`, { headers: { Authorization: `Bearer ${await this.token()}` }, signal: AbortSignal.timeout(8_000) });
    if (response.status === 404) return null;
    if (response.status === 401 || response.status === 403) {
      const body = await response.json().catch(() => ({}));
      this.#denied = { at: Date.now(), status: response.status, code: body.error?.code ?? null, message: "Microsoft Graph refused the app's identity: it needs User.Read.All and GroupMember.Read.All (application permissions, admin consent): scripts/graph-directory-grant.ps1" };
      throw Object.assign(new Error(this.#denied.message), { status: response.status, denied: true });
    }
    if (!response.ok) throw Object.assign(new Error(`Microsoft Graph returned HTTP ${response.status}`), { status: response.status });
    this.#denied = null;
    if (!binary) return response.json();
    const type = String(response.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    const buffer = Buffer.from(await response.arrayBuffer());
    return /^image\/(jpeg|png|gif|webp)$/.test(type) && buffer.length && buffer.length <= MAX_PHOTO_BYTES ? { buffer, contentType: type } : null;
  }

  /**
   * People whose name or account starts with `text`, live from Microsoft Graph (someone who joined after the directory's
   * last sync, for one); null when Graph can't be read.
   */
  async search(text, top = 10) {
    const q = String(text ?? "").trim().slice(0, 60);
    if (q.length < 2 || this.#isDenied()) return null;
    const s = q.replace(/'/g, "''");
    const filter = ["displayName", "givenName", "surname", "mail", "userPrincipalName"].map((f) => `startswith(${f},'${s}')`).join(" or ");
    try {
      const page = await this.#get(`/users?$filter=${encodeURIComponent(filter)}&$select=id,displayName,userPrincipalName,mail,jobTitle,department,accountEnabled,userType&$top=${Math.min(25, Math.max(1, top))}`);
      return (page?.value ?? []).filter((u) => GUID.test(String(u.id ?? "")));
    } catch {
      return null;
    }
  }

  /** A person's profile ({ displayName, jobTitle, department, mail }), cached; null when unknown or Graph can't be read. */
  profileOf(id) {
    const key = keyOf(id);
    return key ? (this.#fresh(this.#profiles, key, PROFILE_MS)?.value ?? null) : null;
  }

  async profile(id) {
    const key = keyOf(id);
    if (!key) return null;
    const cached = this.#fresh(this.#profiles, key, PROFILE_MS);
    if (cached || this.#isDenied()) return cached?.value ?? null;
    return this.#once("profile", key, async () => {
      try {
        const u = await this.#get(`/users/${encodeURIComponent(key)}?$select=id,displayName,jobTitle,department,mail,userPrincipalName`);
        return this.#remember(this.#profiles, key, u ? { id: u.id, displayName: u.displayName ?? null, jobTitle: u.jobTitle ?? null, department: u.department ?? null, mail: u.mail ?? null, userPrincipalName: u.userPrincipalName ?? null } : null);
      } catch {
        return null;
      }
    });
  }

  /** A person's photo ({ buffer, contentType }) from Microsoft Entra ID, cached; null when they have none. */
  async photo(id) {
    const key = keyOf(id);
    if (!key) return null;
    const cached = this.#fresh(this.#photos, key, PHOTO_MS);
    if (cached || this.#isDenied()) return cached?.value ?? null;
    return this.#once("photo", key, async () => {
      try {
        // A small size first (the account menu draws it at 72 px); the original when that size does not exist.
        const value = (await this.#get(`/users/${encodeURIComponent(key)}/photos/240x240/$value`, { binary: true })) ?? (await this.#get(`/users/${encodeURIComponent(key)}/photo/$value`, { binary: true }));
        return this.#remember(this.#photos, key, value);
      } catch {
        // Throttled, unreachable or refused: no photo this time (a refusal pauses the calls for a while).
        return null;
      }
    });
  }

  /** The object IDs of every group a person belongs to (nested groups included), as last read; null when not known. */
  groupIdsOf(id) {
    const key = keyOf(id);
    return key ? (this.#fresh(this.#groups, key, GROUPS_MS)?.value ?? null) : null;
  }

  async refreshGroups(id) {
    const key = keyOf(id);
    if (!key || this.#isDenied()) return null;
    return this.#once("groups", key, async () => {
      try {
        const ids = [];
        // Every membership, filtered to groups here: the /microsoft.graph.group cast needs Graph's eventually consistent
        // advanced queries (ConsistencyLevel), which can trail a membership change.
        for (let next = `/users/${encodeURIComponent(key)}/transitiveMemberOf?$select=id&$top=999`; next; ) {
          const page = await this.#get(next.startsWith("http") ? next.slice(GRAPH.length) : next);
          if (!page) return this.#remember(this.#groups, key, []);
          ids.push(...(page.value ?? []).filter((g) => g["@odata.type"] === "#microsoft.graph.group").map((g) => g.id).filter((g) => GUID.test(g)));
          next = page["@odata.nextLink"] ?? null;
          if (ids.length > 5_000) break;
        }
        return this.#remember(this.#groups, key, [...new Set(ids.map((g) => g.toLowerCase()))]);
      } catch {
        return null;
      }
    });
  }

  /**
   * A signed-in person's groups and profile read before their access is worked out, when they are not cached yet
   * (at most a few seconds: a slow Graph never holds a request up for long). View as reads the colleague's.
   */
  async ensure(identity) {
    if (!identity?.id || !["signed-in", "view-as"].includes(identity.kind)) return;
    const work = [];
    if (this.groupIdsOf(identity.id) === null) work.push(this.refreshGroups(identity.id));
    if (!this.profileOf(identity.id)) work.push(this.profile(identity.id));
    if (!work.length) return;
    await Promise.race([Promise.allSettled(work), new Promise((resolve) => setTimeout(resolve, ENSURE_MS).unref?.())]);
  }

  /** Forgets everything read (tests, and a sign-out of everyone). */
  clear() {
    this.#profiles.clear();
    this.#photos.clear();
    this.#groups.clear();
    this.#denied = null;
  }
}

export const people = new People();

// A directory sync that succeeds (for one, right after the grant) means Graph answers now: ask again at once.
directory.on("change", () => {
  if (directory.lastAttempt?.ok) people.clear();
});
