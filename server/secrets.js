import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { auditLog } from "./audit-log.js";
import { getToken } from "./azure.js";
import { communications, communicationsKeysChanged, config } from "./config.js";
import { savedValuesSync, settings } from "./settings.js";

/**
 * The integrations' keys and secrets, set by Global Administrators in the app and kept in the organisation's Azure Key
 * Vault, write-only: Infobip's API key and webhook token, the Messaging Connect key, a Teams bot's client secret, the
 * Agent Mesh key, the Agent 365 identities' secrets, and the secrets connections (CONNECTION_…) and outbound webhooks
 * (WEBHOOK_…) name. The app reaches the vault with its own identity (Key Vault REST, a token for vault.azure.net; the
 * identity needs Key Vault Secrets Officer on the vault) and keeps the values in memory only: read as it starts and every
 * five minutes, and at once when one is set here. A value set in the app wins over the deployment's environment variable
 * of the same name; removing it here applies the deployment's again.
 *
 * A Key Vault secret is named after its variable with "-" for "_" (INFOBIP_API_KEY → INFOBIP-API-KEY). Setting one puts
 * a new version; removing one puts a disabled version (never a delete: soft-delete would keep the name from being used
 * again for the vault's retention days). Values never leave the server: no answer, log, audit entry, broadcast or error
 * carries one. The settings group secrets.vault (Admin › Data & storage) names the vault; the routes are
 * server/routes/secrets.js, Global Administrators only.
 */

const GROUP = "secrets.vault";
const API_VERSION = "7.4";
const REFRESH_MS = 5 * 60_000;
const TIMEOUT_MS = 15_000;
const MAX_CHARS = 8000;
const MAX_PAGES = 40;
// The secret "Check access" writes the time into (a new version each check; never deleted, never read back as a key).
export const PROBE_SECRET = "workforce-access-check";
const APP_TAG = "ai-workforce";
// What a removed (disabled) version holds: not a secret.
const REMOVED_VALUE = "removed";
// Checks are few: twenty in ten minutes, whoever runs them.
const CHECKS = { max: 20, windowMs: 10 * 60_000 };

/** A variable the app may keep a value for: capitals, digits and _, 3 to 64. */
export const SECRET_NAME = /^[A-Z][A-Z0-9_]{2,63}$/;
/** A Key Vault's URI: https://<name>.vault.azure.net (and the sovereign clouds' hosts). */
export const VAULT_URL = /^https:\/\/[A-Za-z](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){2,23}\.vault\.(?:azure\.net|azure\.cn|usgovcloudapi\.net)\/?$/;
// The names connections and outbound webhooks give their secrets (server/connections.js, server/webhooks.js).
const NAMESPACES = [
  ["CONNECTION_", "Connections"],
  ["WEBHOOK_", "Outbound webhooks"],
];
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const clip = (value, max = 200) => String(value ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const nowIso = () => new Date().toISOString();
const isoOf = (seconds) => (Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000).toISOString() : null);
const normalUrl = (url) => String(url ?? "").trim().replace(/\/+$/, "").toLowerCase();
const hostOf = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return String(url ?? "");
  }
};
const vaultNameOf = (url) => hostOf(url).split(".")[0];
/** The token's audience for a vault: https://vault.azure.net/.default in Azure's public cloud. */
const scopeOf = (url) => `https://vault.${hostOf(url).split(".vault.")[1] ?? "azure.net"}/.default`;
/** INFOBIP_API_KEY → INFOBIP-API-KEY, and back (Key Vault's names are case-insensitive). */
export const vaultSecretName = (name) => name.replace(/_/g, "-");
const variableOf = (secretName) => String(secretName ?? "").toUpperCase().replace(/-/g, "_");
const isSet = (value) => Boolean(String(value ?? "").trim());

/** The deployment's KEY_VAULT_URL, when it is a vault's URI (the default of secrets.vault). */
function deployedUrl() {
  const raw = String(process.env.KEY_VAULT_URL ?? "").trim();
  if (!raw) return "";
  if (VAULT_URL.test(raw)) return normalUrl(raw);
  console.warn("[secrets] KEY_VAULT_URL is not a Key Vault URI (https://<name>.vault.azure.net): ignored");
  return "";
}

export const vaultSettings = settings.define({
  id: GROUP,
  title: "Key Vault",
  area: "Data & storage",
  // Shown in Data & storage's Key Vault card, not below it.
  tab: "card",
  read: "admin",
  apply: "live",
  description: "The Azure Key Vault the integrations' keys and secrets set in the app are kept in. They are write-only: the app reads them back, nobody sees them. The app's identity needs the Key Vault Secrets Officer role on the vault. Empty: keys come from the deployment only.",
  fields: [
    {
      key: "url",
      label: "Key Vault URL",
      type: "text",
      max: 120,
      placeholder: "https://<name>.vault.azure.net",
      pattern: VAULT_URL,
      patternHelp: "the vault's URI, https://<name>.vault.azure.net (Key Vault › Overview › Vault URI)",
      help: "Key Vault › Overview › Vault URI. Another vault: the keys set in the app are read from it at once (the ones in the old vault stay there).",
      default: deployedUrl(),
    },
  ],
});

// ---------- the catalogue: the keys and secrets the platform uses ----------

const infobipUsed = () => isSet(config.infobip.baseUrl) || isSet(communications.sms.get().infobipSender) || isSet(communications.whatsapp.get().infobipSender);

const PLATFORM = [
  { name: "INFOBIP_API_KEY", label: "Infobip API key", phrase: "the Infobip API key", area: "Communications", purpose: "Sends WhatsApp messages and texts through the organisation's Infobip account, and points its senders at this app. Sent to infobip.com only.", used: infobipUsed },
  { name: "INFOBIP_WEBHOOK_TOKEN", label: "Infobip webhook token", phrase: "the Infobip webhook token", area: "Communications", purpose: "Proves that incoming messages and delivery reports on the app's Infobip webhooks come from Infobip: a long random value the app gives Infobip.", used: infobipUsed },
  { name: "SMS_MC_API_KEY", label: "Messaging Connect API key", phrase: "the Messaging Connect API key", area: "Communications", purpose: "Texts from the ACS Messaging Connect partner's number: the partner's API key routes each one.", used: () => isSet(communications.sms.get().mcFrom) },
  { name: "TEAMS_BOT_SECRET", label: "Microsoft Teams bot secret", phrase: "the Microsoft Teams bot secret", area: "Microsoft Teams", purpose: "The client secret of the single-tenant app registration the Teams bot signs in as.", used: () => config.teams?.auth === "app-registration", severity: "high" },
  { name: "MESH_KEY", label: "Agent Mesh key", phrase: "the Agent Mesh key", area: "Agent Mesh", purpose: "The key the partner agents this app serves accept from it (A2A). Not set: a new one each time the app starts.", used: () => false, severity: "high" },
  { name: "AGENT365_SECRETS", label: "Agent 365 identities' secrets", phrase: "the Agent 365 identities' secrets", area: "Microsoft Agent 365", purpose: 'Each Agent 365 blueprint\'s client secret, as JSON {"<blueprint app ID>": "<its client secret>"}: the app checks its agents\' identities with them.', used: () => Array.isArray(config.agent365?.agents?.agents) && config.agent365.agents.agents.length > 0, json: true },
];
const PLATFORM_NAMES = new Set(PLATFORM.map((s) => s.name));
const SIGN_IN = { "api-key": "API key", bearer: "bearer token", basic: "password", "client-credentials": "client secret" };

/** The namespace a name belongs to (CONNECTION_…, WEBHOOK_…), or null. */
const namespaceOf = (name) => NAMESPACES.find(([prefix]) => name.startsWith(prefix) && name.length > prefix.length) ?? null;
/** Whether the app keeps a value for this variable: the platform's keys and the connections' and webhooks' secrets. */
export const keepsSecret = (name) => SECRET_NAME.test(String(name ?? "")) && (PLATFORM_NAMES.has(name) || Boolean(namespaceOf(name)));

/** A secret of a connection or a webhook no setting names (yet): known by its name only. */
function spaceEntry(name) {
  const space = SECRET_NAME.test(name) ? namespaceOf(name) : null;
  if (!space) return null;
  return { name, label: name, phrase: `the secret ${name}`, area: space[1], purpose: space[1] === "Connections" ? "A connection's secret: a connection that names it signs in with it." : "An outbound webhook's signing secret: a webhook that names it signs its deliveries with it.", used: false };
}

/** The secrets the connections and outbound webhooks name now (Admin › Connections, Integration Hub › Outbound webhooks). */
async function integrationSecrets() {
  const out = new Map();
  const add = (entry) => {
    const had = out.get(entry.name);
    out.set(entry.name, had ? { ...had, used: had.used || entry.used } : entry);
  };
  try {
    const { connections, AUTH_NEEDS } = await import("./connections.js");
    for (const c of connections()) {
      if (!(AUTH_NEEDS[c.auth] ?? []).includes("secretVar") || !SECRET_NAME.test(c.secretVar ?? "")) continue;
      const label = `${clip(c.name, 60)} ${SIGN_IN[c.auth] ?? "secret"}`;
      add({ name: c.secretVar, label, phrase: `the ${label} (connection)`, area: "Connections", purpose: `Signs the app in to the connected system “${clip(c.name, 60)}”.`, used: c.enabled !== false });
    }
  } catch (error) {
    console.warn("[secrets] the connections' secrets could not be listed:", error.message);
  }
  try {
    const { webhooks } = await import("./webhooks.js");
    await webhooks.load();
    for (const s of webhooks.list().subscriptions) {
      const name = s.secret?.source === "environment" ? s.secret.variable : null;
      if (!SECRET_NAME.test(name ?? "")) continue;
      const label = `Signing secret of “${clip(s.name, 60)}”`;
      add({ name, label, phrase: `the signing secret of the outbound webhook “${clip(s.name, 60)}”`, area: "Outbound webhooks", purpose: "Signs every delivery to this outbound webhook's receiver (X-Platform-Signature).", used: s.enabled !== false });
    }
  } catch (error) {
    console.warn("[secrets] the outbound webhooks' secrets could not be listed:", error.message);
  }
  return [...out.values()];
}

/** JSON as the deployment's settings take it (plain, or base64:<JSON>), or null. */
function parseJson(text) {
  let raw = String(text ?? "").trim();
  if (!raw) return null;
  try {
    if (raw.startsWith("base64:")) raw = Buffer.from(raw.slice(7), "base64").toString("utf8");
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/** The Agent 365 identities' secrets: { "<blueprint app ID>": "<client secret>" }, at least one. */
function agent365Secrets(text) {
  const json = parseJson(text);
  if (!json || typeof json !== "object" || Array.isArray(json)) return null;
  const entries = Object.entries(json);
  return entries.length && entries.every(([id, secret]) => GUID.test(id) && typeof secret === "string" && secret.trim()) ? json : null;
}

/** A value as Key Vault keeps it: text, trimmed, 1 to 8,000 characters (errors never repeat it). */
function checkedValue(entry, input) {
  if (typeof input !== "string") throw bad("Send the value as text");
  const value = input.trim();
  if (!value) throw bad("Enter the value");
  if (value.length > MAX_CHARS) throw bad(`The value is longer than ${MAX_CHARS.toLocaleString("en-US")} characters`);
  if (value.includes("\u0000")) throw bad("The value has a character Key Vault does not keep");
  if (entry.json && !agent365Secrets(value)) throw bad(`${entry.label}: JSON with each blueprint's app ID (a GUID) and its client secret, {"<blueprint app ID>": "<its client secret>"}, or base64: followed by that JSON in base64`);
  return value;
}

// ---------- Key Vault REST, with the app's identity ----------

/** How the module reaches Azure (the tests replace both): a token with the app's identity, and HTTPS. */
export const probe = {
  token: (scope) => getToken(scope),
  fetch: (url, init) => fetch(url, init),
};

const identityName = () => {
  const clientId = String(process.env.AZURE_CLIENT_ID ?? "").trim();
  const who = config.hosted ? "The app's managed identity" : "The Azure sign-in on this computer";
  return clientId ? `${who} (app ID ${clientId})` : who;
};

/** Why a call never reached the vault: the token, the name or the network. */
function unreachable(host, error) {
  const text = `${error?.code ?? ""} ${error?.cause?.code ?? ""} ${error?.name ?? ""} ${error?.message ?? ""}`;
  if (/ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(text)) return bad(`Nothing answers at ${host}: check the vault's name, and that the app's network reaches it (DNS, private endpoint)`, 503);
  if (/timeout|aborted/i.test(text)) return bad(`${host} did not answer in ${TIMEOUT_MS / 1000} seconds: check that the app's network reaches it (the vault's firewall, a private endpoint)`, 503);
  return bad(`${host} could not be reached: ${clip(error?.message, 160)}`, 503);
}

/** Key Vault's refusal in plain words: what to change, and where. */
function refusal(host, status, json, verb) {
  const codes = `${json?.error?.code ?? ""} ${json?.error?.innererror?.code ?? ""}`;
  const said = clip(json?.error?.message, 220);
  const vault = host.split(".")[0];
  if (status === 401) return bad(`${host} did not accept the app's token (HTTP 401): the vault must be in the app's own Microsoft Entra tenant`, 502);
  if (status === 403 && (/Firewall|IpAddress|ForbiddenByConnection/i.test(codes) || /client address|firewall|public network access|not authorized to access this vault from/i.test(said))) return bad(`The firewall of ${vault} does not let the app in: allow the app's network (a private endpoint, or its outbound address) in the vault's Networking`, 502);
  if (status === 403 && (/ForbiddenByPolicy|AccessDenied/i.test(codes) || /access polic|does not have secrets/i.test(said))) return bad(`${identityName()} may not ${verb} secrets in ${vault}: the vault uses access policies, so give it Get, List and Set on secrets there, or switch the vault to Azure role-based access control and give it Key Vault Secrets Officer`, 502);
  if (status === 403) return bad(`${identityName()} may not ${verb} secrets in ${vault}: give it the Key Vault Secrets Officer role on the vault (Access control (IAM))`, 502);
  if (status === 404) return bad(`${host} answered “not found” (HTTP 404)${said ? `: ${said}` : ""}`, 502);
  if (status === 409 && /deleted|recover/i.test(said)) return bad(`A secret of that name was deleted in ${vault} and is kept there (soft-delete): recover or purge it in the Azure portal (Key Vault › Secrets › Manage deleted secrets), then set it again`, 409);
  if (status === 429) return bad(`${host} is throttling the app's requests: try again in a minute`, 503);
  if (status >= 500) return bad(`${host} answered HTTP ${status}: try again in a minute`, 503);
  return bad(`${host} refused the request (HTTP ${status})${said ? `: ${said}` : ""}`, 502);
}

/** One Key Vault call: { status, ok, json }. The token goes only to the vault's own host. */
async function vaultRequest(url, { method = "GET", body = null } = {}) {
  const target = new URL(url);
  if (!target.searchParams.has("api-version")) target.searchParams.set("api-version", API_VERSION);
  let token;
  try {
    token = await probe.token(scopeOf(url));
  } catch (error) {
    throw bad(`The app could not get a token for Key Vault with its identity: ${clip(error?.message, 200)}`, 503);
  }
  let response;
  try {
    response = await probe.fetch(target.href, {
      method,
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    throw unreachable(target.host, error);
  }
  const text = await response.text().catch(() => "");
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: response.status, ok: response.ok, json };
}

const tagOf = (tags, key) => (tags && typeof tags[key] === "string" ? clip(tags[key], 120) || null : null);
const nameOfId = (id) => {
  const match = /\/secrets\/([^/?#]+)/.exec(String(id ?? ""));
  return match ? decodeURIComponent(match[1]) : null;
};
const versionOfId = (id) => /\/secrets\/[^/?#]+\/([^/?#]+)/.exec(String(id ?? ""))?.[1] ?? null;

/** Every secret in the vault: { name (the variable), secretName, enabled, usable, updatedAt, updatedBy }, no values. */
async function listVault(url, { pages = MAX_PAGES, maxResults = 25 } = {}) {
  const host = new URL(url).hostname;
  const items = [];
  const now = Date.now() / 1000;
  let next = `${url}/secrets?maxresults=${maxResults}`;
  for (let page = 0; next && page < pages; page++) {
    const r = await vaultRequest(next);
    if (!r.ok) throw refusal(new URL(url).host, r.status, r.json, "read");
    for (const item of Array.isArray(r.json?.value) ? r.json.value : []) {
      const secretName = nameOfId(item?.id);
      if (!secretName || item.managed) continue;
      const a = item.attributes ?? {};
      const enabled = a.enabled !== false;
      // Expired, or not valid yet (dates set in the Azure portal): absent, like a removed one.
      const usable = enabled && !(Number(a.exp) > 0 && a.exp <= now) && !(Number(a.nbf) > 0 && a.nbf > now);
      items.push({ name: variableOf(secretName), secretName, enabled, usable, updatedAt: isoOf(a.updated), updatedBy: tagOf(item.tags, "updated-by") });
    }
    // Only the vault's own pages are followed (its links carry :443).
    let link = null;
    try {
      const u = new URL(String(r.json?.nextLink ?? ""));
      link = u.protocol === "https:" && u.hostname === host ? u.href : null;
    } catch {
      link = null;
    }
    next = link;
  }
  return items;
}

/** A secret's current value, or null when it is disabled or gone. */
async function readSecret(url, secretName) {
  const r = await vaultRequest(`${url}/secrets/${encodeURIComponent(secretName)}`);
  if (r.ok && typeof r.json?.value === "string" && r.json.attributes?.enabled !== false) return { value: r.json.value, updatedAt: isoOf(r.json.attributes?.updated), updatedBy: tagOf(r.json.tags, "updated-by") };
  if (r.ok || r.status === 404 || (r.status === 403 && /disabled|expired|not yet valid/i.test(`${r.json?.error?.code ?? ""} ${r.json?.error?.innererror?.code ?? ""} ${r.json?.error?.message ?? ""}`))) return null;
  throw refusal(new URL(url).host, r.status, r.json, "read");
}

/** Puts a new version of a secret: { updatedAt, version } (Key Vault's answer carries the value: it is not kept). */
async function writeSecret(url, secretName, body) {
  const r = await vaultRequest(`${url}/secrets/${encodeURIComponent(secretName)}`, { method: "PUT", body });
  if (!r.ok) throw refusal(new URL(url).host, r.status, r.json, "write");
  return { updatedAt: isoOf(r.json?.attributes?.updated) ?? nowIso(), version: versionOfId(r.json?.id) };
}

/** Runs `fn` over `items`, four at a time. */
async function inBatches(items, fn, size = 4) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  return out;
}

// ---------- the values the app holds ----------

class Secrets extends EventEmitter {
  #values = new Map();
  #removed = new Map();
  #vault = { url: "", ok: null, error: null, checkedAt: null };
  #loadedFrom = "";
  // The vault the latest read is for (under way or done): a vault saved in Admin that differs is read at once.
  #target = "";
  #early = null;
  #loading = null;
  #again = false;
  #generation = 0;
  #timer = null;
  #started = false;
  #checks = [];

  constructor() {
    super();
    this.setMaxListeners(0);
    settings.on("change", ({ id }) => {
      if (id !== GROUP) return;
      this.#early = null;
      // The settings are saved before they are announced, so the vault is compared with the one read (or being read):
      // another vault, or none, is read at once; the same one again only when it could not be read. As the app starts
      // the saved vault is announced again, and is the one being read already.
      if (this.#started && (this.vaultUrl() !== this.#target || (!this.#loading && this.#vault.ok !== true))) this.refresh().catch(() => {});
    });
  }

  /** The vault the app keeps the secrets in now: its URI without a trailing slash, or "" for none. */
  vaultUrl() {
    const url = normalUrl(this.#early ?? vaultSettings.get().url);
    return VAULT_URL.test(url) ? url : "";
  }

  /** The app's value of a variable, else the deployment's, else "". */
  value(name) {
    const kept = this.#values.get(name);
    return kept ? kept.value : (process.env[name] ?? "");
  }

  /** Where a variable's value comes from: "app" (Key Vault), "deployment" or "missing". */
  source(name) {
    if (this.#values.has(name)) return "app";
    return isSet(process.env[name]) ? "deployment" : "missing";
  }

  /** Reads the vault as the app starts, and every five minutes (the hosted app; server/routes/secrets.js). */
  start() {
    if (this.#started) return;
    this.#started = true;
    // The settings file is read after the routes start: the vault saved in Admin is known from it already.
    const saved = savedValuesSync(GROUP).url;
    this.#early = typeof saved === "string" && (!saved.trim() || VAULT_URL.test(saved.trim())) ? saved : null;
    this.refresh().catch(() => {});
    this.#timer = setInterval(() => this.refresh().catch(() => {}), REFRESH_MS);
    this.#timer.unref?.();
  }

  stop() {
    clearInterval(this.#timer);
    this.#timer = null;
    this.#started = false;
  }

  /** Reads the vault again (a read under way is followed by another when something changed meanwhile). */
  refresh() {
    if (this.#loading) {
      this.#again = true;
      return this.#loading;
    }
    this.#loading = (async () => {
      try {
        do {
          this.#again = false;
          await this.#load();
        } while (this.#again);
      } finally {
        this.#loading = null;
      }
    })();
    return this.#loading;
  }

  async #load() {
    const url = this.vaultUrl();
    this.#target = url;
    const generation = this.#generation;
    const before = this.#signature();
    if (!url) {
      this.#loadedFrom = "";
      this.#vault = { url: "", ok: null, error: null, checkedAt: null };
      this.#replace(new Map(), new Map());
    } else {
      try {
        const { values, removed } = await this.#read(url);
        // Set or removed here, or another vault chosen, while it was read: read again.
        if (generation !== this.#generation || url !== this.vaultUrl()) {
          this.#again = true;
          return;
        }
        const first = this.#loadedFrom !== url || !this.#vault.ok;
        this.#loadedFrom = url;
        this.#vault = { url, ok: true, error: null, checkedAt: nowIso() };
        this.#replace(values, removed);
        if (first) console.log(`[secrets] Key Vault ${vaultNameOf(url)}: ${values.size} key${values.size === 1 ? "" : "s"} set in the app`);
      } catch (error) {
        if (url !== this.vaultUrl()) {
          this.#again = true;
          return;
        }
        // A passing failure keeps what was read from this vault before; another vault's values never stay.
        if (this.#loadedFrom !== url) {
          this.#loadedFrom = url;
          this.#replace(new Map(), new Map());
        }
        const message = clip(error.message, 300);
        if (this.#vault.error !== message) console.warn(`[secrets] Key Vault ${vaultNameOf(url)} could not be read: ${message}`);
        this.#vault = { url, ok: false, error: message, checkedAt: nowIso() };
      }
    }
    if (this.#signature() !== before) this.emit("change", { reason: "read" });
  }

  /** The app's keys in the vault: the values of the enabled ones, and when the disabled ones were removed. */
  async #read(url) {
    const items = (await listVault(url)).filter((item) => keepsSecret(item.name));
    const values = new Map();
    const removed = new Map();
    for (const item of items.filter((i) => !i.enabled)) removed.set(item.name, { removedAt: item.updatedAt, removedBy: item.updatedBy });
    const read = await inBatches(
      items.filter((i) => i.usable),
      async (item) => [item, await readSecret(url, item.secretName)],
    );
    for (const [item, got] of read) {
      if (got) values.set(item.name, { value: got.value, updatedAt: got.updatedAt ?? item.updatedAt, updatedBy: got.updatedBy ?? item.updatedBy });
      else removed.set(item.name, { removedAt: item.updatedAt, removedBy: item.updatedBy });
    }
    return { values, removed };
  }

  /** What the console would see differ (a digest of the values, never the values). */
  #signature() {
    const digest = createHash("sha256");
    for (const [name, kept] of [...this.#values].sort(([a], [b]) => a.localeCompare(b))) digest.update(`${name}\u0000${kept.value}\u0000${kept.updatedAt}\u0000${kept.updatedBy}\u0001`);
    return JSON.stringify([this.#vault.url, this.#vault.ok, this.#vault.error, digest.digest("hex"), [...this.#removed].sort(([a], [b]) => a.localeCompare(b))]);
  }

  #replace(values, removed) {
    const names = new Set([...this.#values.keys(), ...values.keys()]);
    const changed = [...names].filter((name) => this.#values.get(name)?.value !== values.get(name)?.value);
    this.#values = values;
    this.#removed = removed;
    this.#apply(changed);
    return changed;
  }

  /** Puts the values into `config` and tells the services that hold on to them (the others read them when they work). */
  #apply(changed) {
    config.infobip.apiKey = this.value("INFOBIP_API_KEY");
    config.infobip.webhookToken = this.value("INFOBIP_WEBHOOK_TOKEN");
    config.sms.messagingConnect.apiKey = this.value("SMS_MC_API_KEY");
    if (!changed.length) return;
    if (changed.includes("AGENT365_SECRETS")) {
      const text = this.value("AGENT365_SECRETS");
      config.agent365.secrets = parseJson(text);
      if (isSet(text) && !config.agent365.secrets) console.warn("[secrets] AGENT365_SECRETS is not valid JSON: ignored");
      import("./agent-identity.js")
        .then(({ agentIdentity }) => {
          agentIdentity.configure(config.agent365);
          if (agentIdentity.applies) agentIdentity.check({ force: true }).catch(() => {});
        })
        .catch((error) => console.warn("[secrets] the Agent 365 identities could not take the new secrets:", error.message));
    }
    const follow = (channel) => {
      try {
        communicationsKeysChanged(channel);
      } catch (error) {
        console.warn(`[secrets] ${channel} could not take its new keys:`, error.message);
      }
    };
    if (changed.some((name) => name === "INFOBIP_API_KEY" || name === "INFOBIP_WEBHOOK_TOKEN")) follow("infobip");
    if (changed.includes("SMS_MC_API_KEY")) follow("sms");
  }

  // ---------- the console's view (never a value) ----------

  vaultView() {
    const url = this.vaultUrl();
    const read = this.#vault.url === url ? this.#vault : { ok: null, error: null, checkedAt: null };
    return { url: url || null, name: url ? vaultNameOf(url) : null, configured: Boolean(url), ok: url ? read.ok : null, error: url ? read.error : null, checkedAt: url ? read.checkedAt : null };
  }

  #entryView(entry) {
    const kept = this.#values.get(entry.name);
    const removed = kept ? null : this.#removed.get(entry.name);
    return {
      name: entry.name,
      label: entry.label,
      purpose: entry.purpose,
      area: entry.area,
      used: Boolean(entry.used),
      source: this.source(entry.name),
      inDeployment: isSet(process.env[entry.name]),
      updatedAt: kept?.updatedAt ?? null,
      updatedBy: kept?.updatedBy ?? null,
      removedAt: removed?.removedAt ?? null,
      removedBy: removed?.removedBy ?? null,
    };
  }

  /** The platform's keys and the integrations' secrets: { name, label, phrase, purpose, area, used, severity, json }. */
  async catalogue() {
    const out = new Map();
    for (const s of PLATFORM) {
      let used = false;
      try {
        used = Boolean(s.used());
      } catch {
        used = false;
      }
      out.set(s.name, { ...s, used });
    }
    for (const entry of await integrationSecrets()) if (!out.has(entry.name)) out.set(entry.name, entry);
    // Keys of connections or webhooks kept in the vault that nothing names any more: shown, to be removed.
    for (const name of [...this.#values.keys(), ...this.#removed.keys()]) if (!out.has(name) && spaceEntry(name)) out.set(name, spaceEntry(name));
    return [...out.values()];
  }

  /** A key the app may keep: from the catalogue, or a connection's or webhook's not named yet (404 otherwise). */
  async entry(name) {
    const key = String(name ?? "");
    const found = SECRET_NAME.test(key) ? (await this.catalogue()).find((s) => s.name === key) : null;
    const entry = found ?? spaceEntry(key);
    if (!entry) throw bad(`${clip(key, 70) || "That"} is not a key the app keeps: the platform's keys, and connections' (CONNECTION_…) and outbound webhooks' (WEBHOOK_…) secrets`, 404);
    return entry;
  }

  /** Where every key comes from, for Admin: { vault, secrets } (`names`: keys of connections or webhooks not named yet). */
  async view({ names = [] } = {}) {
    const list = await this.catalogue();
    const known = new Set(list.map((s) => s.name));
    for (const name of names) {
      const entry = known.has(name) ? null : spaceEntry(String(name ?? ""));
      if (!entry) continue;
      list.push(entry);
      known.add(entry.name);
    }
    return { vault: this.vaultView(), secrets: list.map((entry) => this.#entryView(entry)) };
  }

  // ---------- changes (Global Administrators: server/routes/secrets.js) ----------

  #requireVault() {
    const url = this.vaultUrl();
    if (!url) throw bad("No Key Vault is connected: a Global Administrator connects one in Admin › Data & storage › Key Vault", 409);
    return url;
  }

  #record(identity, entry, { ok, action, detail, url, data = {} }) {
    auditLog.record({
      category: "admin",
      action,
      outcome: ok ? "success" : "failure",
      severity: entry.severity ?? "medium",
      ...(identity ? { actor: identity } : {}),
      target: entry.name,
      detail: clip(detail, 900),
      source: "secrets",
      data: { name: entry.name, vault: vaultNameOf(url), ...data },
    });
  }

  /** Sets or replaces a key in Key Vault (a new version): the app uses it at once. { secret }, never the value. */
  async set(name, input, identity = null) {
    const entry = await this.entry(name);
    const url = this.#requireVault();
    const value = checkedValue(entry, input);
    const by = clip(identity?.name, 120) || "A Global Administrator";
    const had = this.#values.has(entry.name);
    const verb = had ? "Replaced" : "Set";
    let written;
    try {
      written = await writeSecret(url, vaultSecretName(entry.name), { value, contentType: entry.json ? "application/json" : "text/plain", attributes: { enabled: true }, tags: { "updated-by": by, app: APP_TAG } });
    } catch (error) {
      // Key Vault never repeats a value; this makes sure nothing that came back does either.
      const message = value.length >= 4 ? error.message.split(value).join("•••") : error.message;
      this.#record(identity, entry, { ok: false, action: `Could not set ${entry.phrase} in Key Vault`, detail: message, url });
      throw Object.assign(new Error(message), { status: error.status ?? 502 });
    }
    this.#generation++;
    this.#values.set(entry.name, { value, updatedAt: written.updatedAt, updatedBy: by });
    this.#removed.delete(entry.name);
    this.#apply([entry.name]);
    this.#record(identity, entry, { ok: true, action: `${verb} ${entry.phrase} in Key Vault`, detail: `${vaultNameOf(url)} · secret ${vaultSecretName(entry.name)} · used at once${isSet(process.env[entry.name]) ? `, in place of the deployment's ${entry.name}` : ""}`, url, data: { version: written.version, replaced: had } });
    this.emit("change", { name: entry.name });
    return { secret: this.#entryView(entry) };
  }

  /** Removes the app's value: a disabled version in Key Vault (never a delete). The deployment's, if any, applies again. */
  async remove(name, identity = null) {
    const entry = await this.entry(name);
    const url = this.#requireVault();
    // A vault just connected: what it holds decides, once it is read.
    if (this.#loadedFrom !== url) await this.refresh();
    if (url !== this.vaultUrl()) throw bad("Another Key Vault was connected meanwhile: try again", 409);
    if (!this.#values.has(entry.name)) throw bad(`${entry.label} is not set in the app: nothing to remove`, 409);
    const by = clip(identity?.name, 120) || "A Global Administrator";
    let written;
    try {
      written = await writeSecret(url, vaultSecretName(entry.name), { value: REMOVED_VALUE, contentType: "text/plain", attributes: { enabled: false }, tags: { "updated-by": by, app: APP_TAG, removed: "true" } });
    } catch (error) {
      this.#record(identity, entry, { ok: false, action: `Could not remove ${entry.phrase} from Key Vault`, detail: error.message, url });
      throw error;
    }
    this.#generation++;
    this.#values.delete(entry.name);
    this.#removed.set(entry.name, { removedAt: written.updatedAt, removedBy: by });
    this.#apply([entry.name]);
    const deployed = isSet(process.env[entry.name]);
    this.#record(identity, entry, { ok: true, action: `Removed ${entry.phrase} from Key Vault`, detail: `${vaultNameOf(url)} · secret ${vaultSecretName(entry.name)} disabled (kept as a version, not deleted) · ${deployed ? `the deployment's ${entry.name} applies again` : "nothing else sets it now"}`, url, data: { version: written.version } });
    this.emit("change", { name: entry.name });
    return { secret: this.#entryView(entry) };
  }

  /**
   * Whether the app's identity reads (lists) and writes secrets in the vault: `url` one entered but not saved yet, else
   * the saved one. Writing is checked on the secret workforce-access-check (the time, never deleted). { ok, read, write, error }.
   */
  async check(input = null, identity = null) {
    const given = input == null || input === "" ? null : String(input).trim();
    if (given !== null && !VAULT_URL.test(given)) throw bad("Key Vault URL: the vault's URI, https://<name>.vault.azure.net (Key Vault › Overview › Vault URI)");
    const url = given !== null ? normalUrl(given) : this.vaultUrl();
    if (!url) throw bad("Enter the Key Vault URL first (Key Vault › Overview › Vault URI)");
    const now = Date.now();
    this.#checks = this.#checks.filter((at) => now - at < CHECKS.windowMs);
    if (this.#checks.length >= CHECKS.max) throw bad(`${CHECKS.max} checks in ten minutes: try again in a few minutes`, 429);
    this.#checks.push(now);
    const result = { url, name: vaultNameOf(url), ok: false, read: false, write: false, error: null, checkedAt: nowIso() };
    try {
      await listVault(url, { pages: 1, maxResults: 1 });
      result.read = true;
    } catch (error) {
      result.error = error.message;
    }
    try {
      await writeSecret(url, PROBE_SECRET, { value: nowIso(), contentType: "text/plain", tags: { app: APP_TAG, purpose: "The app checks that it may write secrets here" } });
      result.write = true;
    } catch (error) {
      result.error ??= error.message;
    }
    result.ok = result.read && result.write;
    auditLog.record({ category: "admin", action: "Checked the app's access to Key Vault", outcome: result.ok ? "success" : "failure", severity: "info", ...(identity ? { actor: identity } : {}), target: result.name, detail: clip(`${result.name}: reads ${result.read ? "yes" : "no"}, writes ${result.write ? "yes" : "no"}${result.error ? ` · ${result.error}` : ""}`, 900), source: "secrets", data: { vault: result.name, read: result.read, write: result.write } });
    // Access granted since the last read: read the vault again now.
    if (url === this.vaultUrl() && result.read && (this.#vault.url !== url || this.#vault.ok !== true)) this.refresh().catch(() => {});
    return result;
  }
}

export const secrets = new Secrets();

/** The app's value of a key (set in the app, kept in Key Vault), else the deployment's environment variable, else "". */
export const secretValue = (name) => secrets.value(name);

/** Where a key's value comes from: "app" (Key Vault), "deployment" or "missing". Never the value. */
export const secretSource = (name) => secrets.source(name);
