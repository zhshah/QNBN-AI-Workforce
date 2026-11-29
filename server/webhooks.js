import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import dns from "node:dns";
import { EventEmitter } from "node:events";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import path from "node:path";
import { auditLog } from "./audit-log.js";
import { checkFilter, matches, OPERATORS, platformEvents } from "./platform-events.js";
import { secretSource, secretValue } from "./secrets.js";
import { readJson, writeQueue } from "./store.js";

/**
 * Integration Hub › Outbound webhooks: outside systems (Power Automate, Logic Apps, ServiceNow, any HTTPS endpoint)
 * subscribe to the platform's events (server/platform-events.js). Global Administrators create the subscriptions: the
 * receiver's address, the event types (or module.* patterns) and conditions on their data, the format (the event's
 * envelope as it is, or flat fields for Power Automate's "When an HTTP request is received" trigger) and whether the
 * receiver may sit on a private network (a private VNet deployment).
 *
 * Every delivery is a POST of JSON, signed like the TM Forum listeners' (server/tmf.js): X-Platform-Signature is
 * "sha256=" and the hex HMAC-SHA256 of the raw body, keyed with the subscription's signing secret. The secret is 32
 * random bytes the platform generates (shown once, when created or rotated, and kept in its own data file, never in a
 * view), or a variable the subscription names (WEBHOOK_…): set in the app and kept in Key Vault (server/secrets.js), or
 * the deployment's environment variable. A key a
 * receiver's address carries itself (Power Automate's sig=, an Azure Function's code=) is kept with the secrets too: the
 * views show the address masked.
 *
 * A receiver that does not answer 2xx within 10 seconds is tried again after 1, 5 and 30 minutes; after 20 failures in a
 * row the subscription pauses until a person resumes it. Addresses are checked before each connection: loopback,
 * link-local and cloud metadata addresses never, private ranges only for a subscription that allows them, and no
 * redirects are followed. The last 50 deliveries of each subscription are kept for the console.
 */

// WEBHOOKS_FILE and WEBHOOKS_SECRETS_FILE: other files for the subscriptions and their secrets (the tests use temporary ones).
const FILE = process.env.WEBHOOKS_FILE || path.join(import.meta.dirname, "..", "data", "webhooks.json");
const SECRETS_FILE = process.env.WEBHOOKS_SECRETS_FILE || path.join(import.meta.dirname, "..", "data", "webhook-secrets.json");
const MAX_SUBSCRIPTIONS = 50;
const KEEP_DELIVERIES = 50;
const PAUSE_AFTER = 20;
const RETRY_DELAYS = [60_000, 5 * 60_000, 30 * 60_000];
const TIMEOUT_MS = 10_000;
// Events waiting for one receiver at most (a slow receiver never holds the platform's memory), and retries waiting.
const MAX_QUEUE = 500;
const MAX_RETRIES = 200;
const SAVE_MS = 1_000;
const ID = /^WH-[0-9A-F]{6}$/;
const SECRET_VARIABLE = /^WEBHOOK_[A-Z0-9_]{1,60}$/;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
// Query parameters and path segments that carry a key of their own: never shown, never in the subscriptions' file.
const SECRET_PARAM = /^(sig|signature|code|key|apikey|api[-_]key|token|access[-_]token|secret|client[-_]secret|password|pwd|auth|authorization)$/i;
const TOKEN_SEGMENT = /^(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{24,}$/;
const MASK = "•••";

export const FORMATS = {
  envelope: { label: "The event as it is (envelope)", detail: "The platform's event envelope: id, type, occurredAt, source, subject, actor, correlationId, summary and data." },
  "power-automate": { label: "Flat fields (Power Automate, Logic Apps)", detail: "One level of fields: the envelope's (eventId, eventType, eventTime…) and the event's data, ready for dynamic content." },
};
// The flat format's envelope fields; an event's data field with one of these names is sent as data_<name>.
const FLAT_ENVELOPE = ["eventId", "eventType", "eventTime", "eventSource", "eventSummary", "correlationId", "subjectKind", "subjectId", "subjectName", "actorKind", "actorName", "actorId"];

const clip = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const nowIso = () => new Date().toISOString();
const newId = (prefix, bytes = 3) => `${prefix}-${randomBytes(bytes).toString("hex").toUpperCase()}`;
const bad = (message, status = 400, extra = {}) => Object.assign(new Error(message), { status, ...extra });
const invalid = (errors) => bad(errors.join(" · "), 400, { errors });
const minutes = (ms) => Math.round(ms / 60_000);
// Whether the platform runs on a developer's computer (no public address): only then may a receiver be on localhost.
const onDeveloperComputer = () => !String(process.env.PUBLIC_HOSTNAME ?? "").trim();
const hostOf = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
};

/** The signature a receiver checks: "sha256=" and the hex HMAC-SHA256 of the raw body, keyed with the signing secret. */
export const sign = (secret, body) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

/** One delivery in the audit log (its address as the console shows it): a failure always, a success as information. */
function auditDelivery(s, event, e) {
  auditLog.record({
    category: "integration",
    action: e.ok ? `Delivered an event to the outbound webhook “${s.name}”` : `Could not deliver an event to the outbound webhook “${s.name}”`,
    outcome: e.ok ? "success" : "failure",
    severity: e.ok ? "info" : e.paused ? "high" : e.final ? "medium" : "low",
    actor: { kind: "system", name: "Outbound webhooks" },
    target: s.url,
    detail: [`${event.type} (${event.id})`, `attempt ${e.attempt}`, e.status ? `HTTP ${e.status}` : null, `${e.ms} ms`, e.error ? clip(e.error, 200) : null, e.next ? `tried again at ${e.next.slice(11, 16)} UTC` : null, e.paused ? "the webhook paused" : !e.ok && e.final ? "no more tries" : null].filter(Boolean).join(" · "),
    source: "webhooks",
    correlationId: event.correlationId ?? undefined,
    data: { subscriptionId: s.id, deliveryId: e.id, eventId: event.id, eventType: event.type, attempt: e.attempt, status: e.status, ms: e.ms },
  });
}

/** Whether a signature header is the body's (constant time), as a receiver checks it. */
export function verifySignature(secret, body, header) {
  const expected = Buffer.from(sign(secret, body));
  const given = Buffer.from(String(header ?? ""));
  return expected.length === given.length && timingSafeEqual(expected, given);
}

// ---------- addresses: what a delivery may connect to ----------

function v4Class(address) {
  const o = String(address).split(".").map((x) => (/^\d{1,3}$/.test(x) ? Number(x) : NaN));
  if (o.length !== 4 || o.some((x) => !(x >= 0 && x <= 255))) return "reserved";
  const [a, b, c, d] = o;
  if (a === 127) return "loopback";
  if (a === 169 && b === 254) return "link-local";
  // Azure's platform address (WireServer) and other clouds' metadata services outside 169.254/16.
  if ((a === 168 && b === 63 && c === 129 && d === 16) || (a === 100 && b === 100 && c === 100 && d === 200)) return "metadata";
  if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) return "private";
  if (a === 0 || (a === 192 && b === 0 && (c === 0 || c === 2)) || (a === 198 && (b === 18 || b === 19)) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113) || a >= 224) return "reserved";
  return "public";
}

/** An IPv6 address as its eight 16-bit words (a trailing dotted IPv4 and a zone id allowed), or null. */
function v6Words(address) {
  let a = String(address).toLowerCase().split("%")[0];
  const dotted = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(a);
  if (dotted) {
    const o = dotted[2].split(".").map(Number);
    if (o.some((x) => !(x >= 0 && x <= 255))) return null;
    a = `${dotted[1]}${((o[0] << 8) | o[1]).toString(16)}:${((o[2] << 8) | o[3]).toString(16)}`;
  }
  const halves = a.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill("0"), ...tail];
  return groups.every((g) => /^[0-9a-f]{1,4}$/.test(g)) ? groups.map((g) => Number.parseInt(g, 16)) : null;
}

function v6Class(address) {
  const w = v6Words(address);
  if (!w) return "reserved";
  const zero = (from, to) => w.slice(from, to).every((x) => x === 0);
  const v4 = (hi, lo) => `${w[hi] >> 8}.${w[hi] & 255}.${w[lo] >> 8}.${w[lo] & 255}`;
  if (zero(0, 7) && w[7] === 1) return "loopback";
  if (zero(0, 8)) return "reserved";
  if (zero(0, 5) && w[5] === 0xffff) return v4Class(v4(6, 7)); // ::ffff:a.b.c.d
  if (zero(0, 6)) return "reserved"; // ::a.b.c.d
  if (zero(0, 4) && w[4] === 0xffff && w[5] === 0) return "reserved"; // ::ffff:0:a.b.c.d
  if (w[0] === 0x64 && w[1] === 0xff9b) return w[2] === 0 && zero(3, 6) ? v4Class(v4(6, 7)) : "reserved"; // NAT64
  if (w[0] === 0x2002) return v4Class(v4(1, 2)); // 6to4
  if (w[0] === 0x2001 && (w[1] === 0 || w[1] === 0xdb8)) return "reserved"; // Teredo, documentation
  if (w[0] === 0x100 && zero(1, 4)) return "reserved"; // discard-only
  if (w[0] === 0xfd00 && w[1] === 0xec2 && zero(2, 7) && w[7] === 0x254) return "metadata"; // a cloud's IPv6 metadata service
  if ((w[0] & 0xffc0) === 0xfe80) return "link-local";
  if ((w[0] & 0xfe00) === 0xfc00) return "private"; // fc00::/7
  if ((w[0] & 0xffc0) === 0xfec0 || (w[0] & 0xff00) === 0xff00) return "reserved"; // site-local, multicast
  return "public";
}

/** What an address is: public, private, loopback, link-local, metadata or reserved (anything unreadable is reserved). */
export function addressClass(address) {
  const a = String(address ?? "").replace(/^\[|\]$/g, "");
  return isIP(a) === 4 ? v4Class(a) : isIP(a) === 6 ? v6Class(a) : "reserved";
}

/**
 * Why a delivery may not connect to an address, or null. `allowPrivate`: the subscription allows private network
 * addresses; `local`: its address is localhost on a developer's computer (only loopback is then reachable).
 */
export function addressProblem(address, { allowPrivate = false, local = false } = {}) {
  const kind = addressClass(address);
  if (kind === "public") return null;
  if (kind === "loopback") return local ? null : "it points back at the platform's own server (a loopback address), which is never allowed";
  if (kind === "private") return allowPrivate ? null : "it is a private network address: allow private network addresses for this subscription when the receiver is inside your own network";
  if (kind === "link-local" || kind === "metadata") return "it points at the cloud's metadata service or a link-local address, which is never allowed";
  return "it is not a public internet address";
}

/** A receiver's address as given: { url, local } or { problem } (https only; http only for localhost). */
export function addressForm(text) {
  const raw = String(text ?? "").trim();
  if (!raw) return { problem: "Address: the receiver's https:// address" };
  if (raw.length > 2000) return { problem: "Address: at most 2,000 characters" };
  let url;
  try {
    url = new URL(raw);
  } catch {
    return { problem: "Address: a full https:// address, such as the one Power Automate gives its HTTP trigger" };
  }
  const local = LOCAL_HOSTS.has(url.hostname.toLowerCase());
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) return { problem: "Address: https:// only (http:// is for a receiver on the same computer, localhost)" };
  if (url.username || url.password) return { problem: "Address: no user name or password in it: the platform signs every delivery instead" };
  if (local && !onDeveloperComputer()) return { problem: "Address: localhost is reached only when the platform runs on a developer's computer: give the receiver's https:// address" };
  url.hash = "";
  return { url, local };
}

/** The address as the console shows it (keys it carries masked) and whether anything was masked. */
export function maskedAddress(url) {
  let masked = false;
  const segments = url.pathname.split("/").map((s) => {
    if (!TOKEN_SEGMENT.test(s)) return s;
    masked = true;
    return MASK;
  });
  const params = url.search
    .slice(1)
    .split("&")
    .filter(Boolean)
    .map((part) => {
      const [key, ...rest] = part.split("=");
      let name = key;
      try {
        name = decodeURIComponent(key);
      } catch {
        // A name that cannot be decoded is checked as it is.
      }
      if (!SECRET_PARAM.test(name) || !rest.join("=")) return part;
      masked = true;
      return `${key}=${MASK}`;
    });
  return { shown: `${url.protocol}//${url.host}${segments.join("/")}${params.length ? `?${params.join("&")}` : ""}`, masked };
}

// ---------- the formats ----------

const flatKey = (key) => (FLAT_ENVELOPE.includes(key) ? `data_${key}` : key);
const flatValue = (value) => {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) return value.every((x) => x === null || typeof x !== "object") ? value.filter((x) => x !== null).join(", ") : JSON.stringify(value);
  return typeof value === "object" ? JSON.stringify(value) : value;
};

/** An event as flat fields (the Power Automate format): the envelope's first, then the event's data. */
export function flatten(event) {
  const out = {
    eventId: event.id,
    eventType: event.type,
    eventTime: event.occurredAt,
    eventSource: event.source ?? null,
    eventSummary: event.summary ?? null,
    correlationId: event.correlationId ?? null,
    subjectKind: event.subject?.kind ?? null,
    subjectId: event.subject?.id ?? null,
    subjectName: event.subject?.name ?? null,
    actorKind: event.actor?.kind ?? null,
    actorName: event.actor?.name ?? null,
    actorId: event.actor?.id ?? null,
  };
  for (const [key, value] of Object.entries(event.data ?? {})) out[flatKey(key)] = flatValue(value);
  return out;
}

const typeMatches = (pattern, type) => pattern === "*" || pattern === type || (pattern.endsWith(".*") && type.startsWith(pattern.slice(0, -1)));
const nullable = (type) => ({ type: [type, "null"] });
const FLAT_TYPE = { text: "string", number: "number", boolean: "boolean", date: "string", list: "string", object: "string" };
const ENVELOPE_TYPE = { text: "string", number: "number", boolean: "boolean", date: "string", list: "array", object: "object" };
const described = (schema, description) => ({ ...schema, description });

/**
 * The JSON schema of what a subscription to these types (or patterns) receives in a format: what Power Automate's
 * "When an HTTP request is received" trigger (and Logic Apps' Request trigger) take to offer the fields as dynamic content.
 */
export function schemaFor(patterns, format = "power-automate", catalog = platformEvents.catalog()) {
  const list = (Array.isArray(patterns) ? patterns : [patterns]).filter(Boolean);
  const types = catalog.filter((t) => list.some((p) => typeMatches(p, t.type)));
  if (format === "power-automate") {
    const properties = {
      eventId: described({ type: "string" }, "The event's ID (EV-…): the same on every retry of it"),
      eventType: described({ type: "string" }, "The event type, such as mission.completed"),
      eventTime: described({ type: "string" }, "When it happened (ISO 8601, UTC)"),
      eventSource: described(nullable("string"), "The module it comes from"),
      eventSummary: described(nullable("string"), "What happened, in one line"),
      correlationId: described(nullable("string"), "The mission it belongs to (WF-…), when it belongs to one"),
      subjectKind: described(nullable("string"), "What it is about: mission, order, call…"),
      subjectId: described(nullable("string"), "Its ID"),
      subjectName: described(nullable("string"), "Its name"),
      actorKind: described(nullable("string"), "Who did it: person, agent or system"),
      actorName: described(nullable("string"), "Their name"),
      actorId: described(nullable("string"), "Their ID, when known"),
    };
    for (const t of types) for (const f of t.fields) properties[flatKey(f.key)] ??= described(nullable(FLAT_TYPE[f.type] ?? "string"), f.label);
    return { type: "object", properties };
  }
  const data = {};
  for (const t of types) for (const f of t.fields) data[f.key] ??= described(nullable(ENVELOPE_TYPE[f.type] ?? "string"), f.label);
  const party = { type: ["object", "null"], properties: { kind: nullable("string"), id: nullable("string"), name: nullable("string") } };
  return {
    type: "object",
    properties: {
      id: described({ type: "string" }, "The event's ID (EV-…): the same on every retry of it"),
      type: described({ type: "string" }, "The event type, such as mission.completed"),
      version: { type: "integer" },
      occurredAt: described({ type: "string" }, "When it happened (ISO 8601, UTC)"),
      source: nullable("string"),
      subject: party,
      actor: party,
      correlationId: described(nullable("string"), "The mission it belongs to (WF-…), when it belongs to one"),
      causationId: nullable("string"),
      depth: { type: "integer" },
      summary: nullable("string"),
      data: { type: "object", properties: data },
    },
  };
}

// ---------- the subscriptions ----------

const blank = () => ({ version: 1, subscriptions: [], retries: [] });
const secretsBlank = () => ({ version: 1, secrets: {} });
const defaultResolve = (host) => dns.promises.lookup(host, { all: true, verbatim: true });
const freshStats = () => ({ delivered: 0, failed: 0, lastAt: null, lastOkAt: null, lastStatus: null, lastError: null });

class Webhooks extends EventEmitter {
  #data = blank();
  #secrets = secretsBlank();
  #write = writeQueue(FILE, "webhooks");
  #writeSecrets = writeQueue(SECRETS_FILE, "webhook secrets");
  #loaded = null;
  #unsubscribe = null;
  #queues = new Map();
  #running = new Map();
  #timers = new Map();
  #saveTimer = null;
  #changeTimer = null;
  #audit = null;
  #retryDelays = RETRY_DELAYS;
  #timeoutMs = TIMEOUT_MS;
  #pauseAfter = PAUSE_AFTER;
  #resolve = defaultResolve;

  constructor() {
    super();
    this.setMaxListeners(0);
  }

  /** Reads the subscriptions, their pending retries and their secrets (once). */
  load() {
    this.#loaded ??= Promise.all([readJson(FILE), readJson(SECRETS_FILE)]).then(([data, secrets]) => {
      if (data?.version === 1 && Array.isArray(data.subscriptions)) {
        this.#data = {
          version: 1,
          subscriptions: data.subscriptions.filter((s) => ID.test(s?.id ?? "")).map((s) => ({ ...s, stats: { ...freshStats(), ...(s.stats ?? {}) }, deliveries: Array.isArray(s.deliveries) ? s.deliveries.slice(0, KEEP_DELIVERIES) : [], failures: Number(s.failures) || 0 })),
          retries: Array.isArray(data.retries) ? data.retries.filter((r) => r?.subId && r.event?.id) : [],
        };
      }
      if (secrets?.version === 1 && secrets.secrets && typeof secrets.secrets === "object") this.#secrets = { version: 1, secrets: secrets.secrets };
    });
    return this.#loaded;
  }

  /** Follows the platform's events and arms the retries a restart interrupted. */
  start() {
    if (this.#unsubscribe) return;
    this.#unsubscribe = platformEvents.subscribe((event) => this.#dispatch(event), { types: ["*"], name: "Outbound webhooks" });
    for (const r of this.#data.retries) this.#arm(r);
  }

  /** Stops following the events and every timer (the tests, and a restart). */
  stop() {
    this.#unsubscribe?.();
    this.#unsubscribe = null;
    for (const t of this.#timers.values()) clearTimeout(t);
    this.#timers.clear();
    for (const queue of this.#queues.values()) queue.splice(0);
    this.#queues.clear();
    clearTimeout(this.#saveTimer);
    this.#saveTimer = null;
    clearTimeout(this.#changeTimer);
    this.#changeTimer = null;
  }

  /** Lets Access management record who changed what (server/routes/platform-events.js wires its audit trail). */
  useAudit(audit) {
    this.#audit = audit;
  }

  /** The tests: shorter retries and timeouts, and DNS answers of their own (`resolve(host)` → [{ address, family }]). */
  tune({ retryDelays, timeoutMs, pauseAfter, resolve } = {}) {
    if (Array.isArray(retryDelays)) this.#retryDelays = retryDelays.map(Number);
    if (timeoutMs) this.#timeoutMs = Number(timeoutMs);
    if (pauseAfter) this.#pauseAfter = Number(pauseAfter);
    if (resolve !== undefined) this.#resolve = resolve ?? defaultResolve;
  }

  /** Resolves when every delivery under way has finished (the retries waiting for their time are not waited for). */
  async idle() {
    for (let i = 0; i < 50 && (this.#running.size || [...this.#queues.values()].some((q) => q.length)); i++) await Promise.all([...this.#running.values()]);
  }

  // ---- views: never a secret ----

  #find(id) {
    const s = ID.test(String(id ?? "")) ? this.#data.subscriptions.find((x) => x.id === id) : null;
    if (!s) throw bad("No such outbound webhook", 404);
    return s;
  }

  #secretView(s) {
    if (s.secretVar) return { source: "environment", variable: s.secretVar, set: Boolean(secretValue(s.secretVar)), from: secretSource(s.secretVar) };
    return { source: "app", set: Boolean(this.#secrets.secrets[s.id]?.signing), createdAt: this.#secrets.secrets[s.id]?.signingAt ?? null };
  }

  #view(s) {
    const pending = this.#data.retries.filter((r) => r.subId === s.id).length + (this.#queues.get(s.id)?.length ?? 0);
    return {
      id: s.id,
      name: s.name,
      url: s.url,
      urlMasked: Boolean(s.urlMasked),
      host: hostOf(s.url),
      events: s.events,
      where: s.where,
      enabled: s.enabled,
      format: s.format,
      formatLabel: FORMATS[s.format]?.label ?? s.format,
      allowPrivate: Boolean(s.allowPrivate),
      secret: this.#secretView(s),
      status: !s.enabled ? "off" : s.paused ? "paused" : "on",
      paused: s.paused ?? null,
      failures: s.failures ?? 0,
      stats: s.stats,
      last: s.deliveries[0] ?? null,
      pending,
      createdAt: s.createdAt,
      createdBy: s.createdBy,
      updatedAt: s.updatedAt ?? null,
      updatedBy: s.updatedBy ?? null,
      schema: schemaFor(s.events, s.format),
    };
  }

  list() {
    return {
      subscriptions: this.#data.subscriptions.map((s) => this.#view(s)),
      formats: Object.entries(FORMATS).map(([key, f]) => ({ key, ...f })),
      operators: OPERATORS,
      limits: { subscriptions: MAX_SUBSCRIPTIONS, retryMinutes: this.#retryDelays.map((ms) => Math.round((ms / 60_000) * 10) / 10), timeoutSeconds: Math.round(this.#timeoutMs / 1000), pauseAfter: this.#pauseAfter, kept: KEEP_DELIVERIES },
      headers: [
        { name: "X-Platform-Event", detail: "The event type" },
        { name: "X-Platform-Event-Id", detail: "The event's ID: the same on every retry" },
        { name: "X-Platform-Delivery", detail: "This delivery's ID" },
        { name: "X-Platform-Delivery-Attempt", detail: "1, then 2 to 4 for the retries" },
        { name: "X-Platform-Signature", detail: "sha256= and the hex HMAC-SHA256 of the raw body, keyed with the signing secret" },
      ],
      onDeveloperComputer: onDeveloperComputer(),
    };
  }

  view(id) {
    return this.#view(this.#find(id));
  }

  deliveries(id) {
    const s = this.#find(id);
    return { id: s.id, name: s.name, deliveries: s.deliveries };
  }

  schema(types, format = "power-automate") {
    const list = String(types ?? "")
      .split(",")
      .map((t) => clip(t, 80))
      .filter(Boolean)
      .slice(0, 40);
    return { types: list, format: FORMATS[format] ? format : "power-automate", schema: schemaFor(list, FORMATS[format] ? format : "power-automate") };
  }

  // ---- changes (Global Administrators: server/routes/platform-events.js) ----

  /**
   * The subscription a person asks for, checked: { fields, fullUrl, warnings } or a 400 that lists every problem. The
   * receiver's address is looked up (its addresses must be allowed) when it is new or the private-network switch changes.
   */
  async #checked(input, existing = null) {
    const errors = [];
    const warnings = [];
    const has = (key) => input && Object.hasOwn(input, key) && input[key] !== undefined;
    const name = clip(has("name") ? input.name : existing?.name, 80);
    if (name.length < 2) errors.push("Name: 2 to 80 characters");
    const format = has("format") ? input.format : (existing?.format ?? "envelope");
    if (!FORMATS[format]) errors.push("Format: the event as it is (envelope) or flat fields (Power Automate)");
    const enabled = has("enabled") ? input.enabled !== false : (existing?.enabled ?? true);
    const allowPrivate = has("allowPrivate") ? input.allowPrivate === true : Boolean(existing?.allowPrivate);
    let filter = null;
    try {
      filter = checkFilter({ types: has("events") ? input.events : existing?.events, where: has("where") ? input.where : (existing?.where ?? []) });
    } catch (error) {
      errors.push(...(error.errors ?? [error.message]).map((e) => (/^Condition/.test(e) ? e : `Events: ${e}`)));
    }
    // The signing secret: the platform's own, or a variable (set in the app's Key Vault, or the deployment's).
    const source = has("secret") ? (input.secret?.source === "environment" ? "environment" : "app") : existing?.secretVar ? "environment" : "app";
    let secretVar = null;
    if (source === "environment") {
      secretVar = clip(has("secret") ? input.secret?.variable : existing?.secretVar, 64).toUpperCase();
      if (!SECRET_VARIABLE.test(secretVar)) errors.push("Signing secret: the environment variable's name starts with WEBHOOK_ (capital letters, digits and _), such as WEBHOOK_SERVICENOW_SECRET");
      else if (!secretValue(secretVar)) warnings.push(`${secretVar} is not set yet: deliveries wait until it is (set it in Admin › Data & storage › Key Vault, or in the deployment)`);
    }
    // The address: unchanged when the console sends back what it was shown.
    const given = has("url") ? String(input.url ?? "").trim() : null;
    const keep = existing && (given === null || given === existing.url);
    const fullUrl = keep ? this.#targetOf(existing) : given;
    let shown = existing?.url ?? null;
    let masked = Boolean(existing?.urlMasked);
    const form = addressForm(fullUrl);
    if (form.problem) errors.push(form.problem);
    else {
      ({ shown, masked } = maskedAddress(form.url));
      if (!keep || allowPrivate !== Boolean(existing?.allowPrivate)) {
        const problem = await this.#reachable(form.url, { allowPrivate, local: form.local });
        if (problem) errors.push(`Address: ${problem}`);
      }
    }
    if (errors.length) throw invalid(errors);
    return { fields: { name, url: shown, urlMasked: masked, events: filter.types, where: filter.where, enabled, format, allowPrivate, secretVar }, fullUrl: form.url.href, warnings };
  }

  /** Why the receiver's host cannot be reached under these rules, or null (its name is looked up). */
  async #reachable(url, policy) {
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (isIP(host)) {
      const problem = addressProblem(host, policy);
      return problem ? `${host}: ${problem}` : null;
    }
    let addresses;
    try {
      addresses = (await this.#resolve(host)) ?? [];
    } catch {
      return `${host} does not resolve: check the address`;
    }
    const list = addresses.map((a) => (typeof a === "string" ? a : a?.address)).filter((a) => isIP(a ?? ""));
    if (!list.length) return `${host} does not resolve: check the address`;
    for (const address of list) {
      const problem = addressProblem(address, policy);
      if (problem) return `${host} (${address}): ${problem}`;
    }
    return null;
  }

  /** The full address a delivery goes to: the one kept with the secrets when the console shows it masked. */
  #targetOf(s) {
    return this.#secrets.secrets[s.id]?.url ?? s.url;
  }

  #keepSecrets(id, { url = undefined, signing = undefined } = {}) {
    const entry = { ...(this.#secrets.secrets[id] ?? {}) };
    if (url !== undefined) {
      if (url) entry.url = url;
      else delete entry.url;
    }
    if (signing !== undefined) {
      if (signing) Object.assign(entry, { signing, signingAt: nowIso() });
      else {
        delete entry.signing;
        delete entry.signingAt;
      }
    }
    if (Object.keys(entry).length) this.#secrets.secrets[id] = entry;
    else delete this.#secrets.secrets[id];
    return this.#writeSecrets(JSON.stringify(this.#secrets, null, 1));
  }

  async create(input, identity) {
    await this.load();
    if (this.#data.subscriptions.length >= MAX_SUBSCRIPTIONS) throw bad(`At most ${MAX_SUBSCRIPTIONS} outbound webhooks: delete one you no longer use first`, 409);
    const { fields, fullUrl, warnings } = await this.#checked(input);
    const s = { id: newId("WH"), ...fields, createdAt: nowIso(), createdBy: clip(identity?.name, 80) || "A Global Administrator", updatedAt: null, updatedBy: null, paused: null, failures: 0, stats: freshStats(), deliveries: [] };
    while (this.#data.subscriptions.some((x) => x.id === s.id)) s.id = newId("WH");
    const secret = s.secretVar ? null : randomBytes(32).toString("base64url");
    this.#data.subscriptions.push(s);
    await Promise.all([this.#keepSecrets(s.id, { url: s.urlMasked ? fullUrl : null, signing: secret }), this.#save()]);
    this.#log(identity, `Created the outbound webhook “${s.name}”`, s.name, `${hostOf(s.url)} · ${s.events.join(", ")}${s.where.length ? ` · ${s.where.length} condition${s.where.length === 1 ? "" : "s"}` : ""} · ${FORMATS[s.format].label}${s.allowPrivate ? " · private network addresses allowed" : ""} · signing secret ${s.secretVar ? `from ${s.secretVar}` : "generated by the platform"}`);
    this.#changed();
    return { webhook: this.#view(s), ...(secret ? { secret } : {}), warnings };
  }

  async update(id, input, identity) {
    await this.load();
    const s = this.#find(id);
    const before = { ...s, events: [...s.events], where: [...s.where] };
    const { fields, fullUrl, warnings } = await this.#checked(input ?? {}, s);
    const changes = [];
    if (fields.name !== s.name) changes.push(`name “${fields.name}”`);
    if (fields.url !== s.url || fullUrl !== this.#targetOf(s)) changes.push(`address ${hostOf(fields.url)}`);
    if (JSON.stringify(fields.events) !== JSON.stringify(s.events)) changes.push(`events ${fields.events.join(", ")}`);
    if (JSON.stringify(fields.where) !== JSON.stringify(s.where)) changes.push(fields.where.length ? `${fields.where.length} condition${fields.where.length === 1 ? "" : "s"}` : "no conditions");
    if (fields.format !== s.format) changes.push(FORMATS[fields.format].label);
    if (fields.enabled !== s.enabled) changes.push(fields.enabled ? "switched on" : "switched off");
    if (fields.allowPrivate !== Boolean(s.allowPrivate)) changes.push(fields.allowPrivate ? "private network addresses allowed" : "private network addresses refused");
    if (fields.secretVar !== (s.secretVar ?? null)) changes.push(fields.secretVar ? `signing secret from ${fields.secretVar}` : "signing secret generated by the platform");
    if (!changes.length) return { webhook: this.#view(s), warnings };
    Object.assign(s, fields, { updatedAt: nowIso(), updatedBy: clip(identity?.name, 80) || "A Global Administrator" });
    // A secret of the platform's own when the subscription stops naming a variable (shown once, like a new one).
    const secret = before.secretVar && !s.secretVar ? randomBytes(32).toString("base64url") : null;
    await Promise.all([this.#keepSecrets(s.id, { url: s.urlMasked ? fullUrl : null, ...(secret ? { signing: secret } : s.secretVar ? { signing: null } : {}) }), this.#save()]);
    if (!s.enabled) this.#drop(s.id);
    this.#log(identity, `Changed the outbound webhook “${s.name}”`, s.name, changes.join(" · "));
    this.#changed();
    return { webhook: this.#view(s), ...(secret ? { secret } : {}), warnings };
  }

  async remove(id, identity) {
    await this.load();
    const s = this.#find(id);
    this.#drop(s.id);
    this.#data.subscriptions = this.#data.subscriptions.filter((x) => x.id !== s.id);
    await Promise.all([this.#keepSecrets(s.id, { url: null, signing: null }), this.#save()]);
    this.#log(identity, `Deleted the outbound webhook “${s.name}”`, s.name, hostOf(s.url));
    this.#changed();
    return { ok: true };
  }

  async rotate(id, identity) {
    await this.load();
    const s = this.#find(id);
    if (s.secretVar) throw bad(`The signing secret is ${s.secretVar}, set in Key Vault or the deployment: rotate it there (Admin › Data & storage › Key Vault, or the deployment's secrets)`, 409);
    const secret = randomBytes(32).toString("base64url");
    await this.#keepSecrets(s.id, { signing: secret });
    this.#log(identity, `Rotated the signing secret of the outbound webhook “${s.name}”`, s.name, "The receiver needs the new secret: deliveries are signed with it from now on");
    this.#changed();
    return { webhook: this.#view(s), secret };
  }

  async resume(id, identity) {
    await this.load();
    const s = this.#find(id);
    if (!s.paused) throw bad("It is not paused", 409);
    const was = s.paused;
    Object.assign(s, { paused: null, failures: 0, updatedAt: nowIso(), updatedBy: clip(identity?.name, 80) || "A Global Administrator" });
    await this.#save();
    this.#log(identity, `Resumed the outbound webhook “${s.name}”`, s.name, `Paused since ${was.at}: ${was.reason}`);
    this.#changed();
    return { webhook: this.#view(s) };
  }

  /** The console's Test: a webhook.test event, sent to this subscription only (whatever its events), once. */
  async test(id, identity) {
    await this.load();
    const s = this.#find(id);
    const event = platformEvents.publish(
      "webhook.test",
      { subscriptionId: s.id, name: s.name, message: "A test event from the Integration Hub: the receiver works when it answers 2xx and the signature checks out." },
      { subject: { kind: "webhook", id: s.id, name: s.name }, actor: identity ? { kind: "person", name: identity.name, id: identity.id ?? null } : null, summary: `Test event for the outbound webhook “${s.name}”` },
    );
    if (!event) throw bad("The test event could not be published: try again in a minute", 429);
    const delivery = await this.#attempt(s, event, 1, { test: true });
    this.#log(identity, `Sent a test event to the outbound webhook “${s.name}”`, s.name, delivery.ok ? `Delivered: HTTP ${delivery.status} in ${delivery.ms} ms` : `Not delivered: ${delivery.error}`);
    return { delivery, event: { id: event.id, type: event.type }, webhook: this.#view(s) };
  }

  #log(identity, action, target, detail) {
    try {
      this.#audit?.(identity ?? { kind: "system", name: "Outbound webhooks" }, { category: "integration", action, target, detail: clip(detail, 400) });
    } catch (error) {
      console.error("[webhooks] audit:", error.message);
    }
  }

  // ---- delivering ----

  #dispatch(event) {
    // A test goes to its own subscription only, straight from test().
    if (event?.type === "webhook.test") return;
    for (const s of this.#data.subscriptions) {
      if (!s.enabled || s.paused) continue;
      if (!matches(event, { types: s.events, where: s.where })) continue;
      this.#enqueue(s.id, { event, attempt: 1 });
    }
  }

  #enqueue(id, job) {
    const queue = this.#queues.get(id) ?? [];
    if (queue.length >= MAX_QUEUE) {
      const s = this.#data.subscriptions.find((x) => x.id === id);
      if (s && Date.now() - Date.parse(s.droppedAt ?? 0) > 60_000) {
        s.droppedAt = nowIso();
        console.warn(`[webhooks] ${s.id} “${s.name}”: ${MAX_QUEUE} events wait for the receiver; newer ones are not sent`);
      }
      return;
    }
    queue.push(job);
    this.#queues.set(id, queue);
    this.#pump(id);
  }

  // One delivery at a time for each subscription, in order. It is marked running before it starts and unmarked in the
  // same turn as its queue empties, so an event queued just after always finds a pump.
  #pump(id) {
    if (this.#running.has(id)) return;
    let release;
    this.#running.set(id, new Promise((resolve) => (release = resolve)));
    (async () => {
      try {
        for (let job = this.#queues.get(id)?.shift(); job; job = this.#queues.get(id)?.shift()) {
          const s = this.#data.subscriptions.find((x) => x.id === id);
          if (!s || !s.enabled || s.paused) continue;
          try {
            await this.#attempt(s, job.event, job.attempt);
          } catch (error) {
            console.error(`[webhooks] ${id}: a delivery could not be made: ${error.message}`);
          }
        }
      } finally {
        this.#running.delete(id);
        if (!this.#queues.get(id)?.length) this.#queues.delete(id);
        release();
      }
    })();
  }

  #signingSecret(s) {
    if (s.secretVar) {
      const value = secretValue(s.secretVar);
      return value ? { value } : { problem: `${s.secretVar} is not set in the deployment or in the app: set it in Admin › Data & storage › Key Vault` };
    }
    const value = this.#secrets.secrets[s.id]?.signing;
    return value ? { value } : { problem: "It has no signing secret: rotate it to make one" };
  }

  /** One delivery of one event (`attempt` 1 to 4): logged, and tried again later or paused when it fails. */
  async #attempt(s, event, attempt, { test = false } = {}) {
    const started = Date.now();
    const id = newId("DL", 4);
    const body = JSON.stringify(s.format === "power-automate" ? flatten(event) : event);
    const secret = this.#signingSecret(s);
    const target = this.#targetOf(s);
    let status = null;
    let error = null;
    try {
      if (secret.problem) throw bad(secret.problem);
      const form = addressForm(target);
      if (form.problem) throw bad(form.problem);
      const answer = await this.#post(form, body, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Length": Buffer.byteLength(body),
        "User-Agent": "AI-Workforce-Webhooks/1.0",
        "X-Platform-Event": event.type,
        "X-Platform-Event-Id": event.id,
        "X-Platform-Delivery": id,
        "X-Platform-Delivery-Attempt": String(attempt),
        "X-Platform-Signature": sign(secret.value, body),
      }, { allowPrivate: Boolean(s.allowPrivate), local: form.local });
      status = answer.status;
      if (status >= 300 && status < 400) error = `The receiver answered with a redirect (HTTP ${status}), which is not followed: give its final address`;
      else if (status < 200 || status >= 300) error = `HTTP ${status}${answer.text ? `: ${clip(answer.text, 160)}` : ""}`;
    } catch (e) {
      error = e.name === "TimeoutError" || e.name === "AbortError" ? `No answer within ${Math.round(this.#timeoutMs / 1000)} s` : e.code === "ECONNREFUSED" ? "The receiver refused the connection" : e.code === "ENOTFOUND" || e.code === "EAI_AGAIN" ? `${hostOf(target)} does not resolve` : e.code === "ECONNRESET" ? "The receiver closed the connection" : clip(e.message, 240);
    }
    const ok = !error;
    const entry = { id, at: nowIso(), eventId: event.id, type: event.type, attempt, status, ok, ms: Date.now() - started, error, test, next: null, final: false };
    // The subscription may have been deleted, or paused, while the receiver answered.
    const current = this.#data.subscriptions.find((x) => x.id === s.id);
    if (!current) {
      if (!test) auditDelivery(s, event, entry);
      return entry;
    }
    current.deliveries = [entry, ...current.deliveries].slice(0, KEEP_DELIVERIES);
    Object.assign(current.stats, { lastAt: entry.at, lastStatus: status, lastError: error });
    if (ok) {
      Object.assign(current.stats, { delivered: current.stats.delivered + 1, lastOkAt: entry.at });
      current.failures = 0;
    } else if (!test) {
      current.stats.failed += 1;
      current.failures = (current.failures ?? 0) + 1;
      if (current.failures >= this.#pauseAfter && !current.paused) {
        Object.assign(entry, { final: true, paused: true });
        this.#pause(current, error);
      } else if (attempt <= this.#retryDelays.length && current.enabled && !current.paused) {
        const due = Date.now() + this.#retryDelays[attempt - 1];
        entry.next = new Date(due).toISOString();
        this.#retry(current, event, attempt + 1, due);
      } else entry.final = true;
    }
    // A test is in the audit log as its person's own action (test()); every other delivery is the webhooks'.
    if (!test) auditDelivery(current, event, entry);
    this.#saveSoon();
    this.#changed();
    return entry;
  }

  #pause(s, error) {
    s.paused = { at: nowIso(), reason: `${this.#pauseAfter} deliveries in a row failed (the last: ${clip(error, 200)})` };
    this.#drop(s.id);
    console.warn(`[webhooks] ${s.id} “${s.name}” paused: ${s.paused.reason}`);
    this.#log(null, `Paused the outbound webhook “${s.name}”`, s.name, s.paused.reason);
    platformEvents.publish("webhook.paused", { subscriptionId: s.id, name: s.name, failures: s.failures, lastError: clip(error, 300) }, { subject: { kind: "webhook", id: s.id, name: s.name }, actor: { kind: "system", name: "Outbound webhooks" }, summary: `The outbound webhook “${s.name}” paused after ${s.failures} failed deliveries in a row` });
  }

  /** Forgets what waits for a subscription (deleted, switched off or paused): its queue and its retries. */
  #drop(id) {
    this.#queues.get(id)?.splice(0);
    this.#queues.delete(id);
    for (const r of this.#data.retries.filter((x) => x.subId === id)) {
      clearTimeout(this.#timers.get(r.id));
      this.#timers.delete(r.id);
    }
    this.#data.retries = this.#data.retries.filter((x) => x.subId !== id);
  }

  #retry(s, event, attempt, due) {
    const mine = this.#data.retries.filter((x) => x.subId === s.id);
    if (mine.length >= MAX_RETRIES) {
      const oldest = mine[0];
      clearTimeout(this.#timers.get(oldest.id));
      this.#timers.delete(oldest.id);
      this.#data.retries = this.#data.retries.filter((x) => x.id !== oldest.id);
    }
    const r = { id: newId("RT", 4), subId: s.id, attempt, dueAt: new Date(due).toISOString(), event };
    this.#data.retries.push(r);
    this.#arm(r);
  }

  #arm(r) {
    const wait = Math.max(0, Date.parse(r.dueAt) - Date.now());
    const timer = setTimeout(() => {
      this.#timers.delete(r.id);
      this.#data.retries = this.#data.retries.filter((x) => x.id !== r.id);
      this.#saveSoon();
      this.#enqueue(r.subId, { event: r.event, attempt: r.attempt });
    }, wait);
    timer.unref?.();
    this.#timers.set(r.id, timer);
  }

  /** POSTs the body to the receiver: each address checked as the connection is made (no DNS rebinding), no redirects. */
  #post({ url, local }, body, headers, policy) {
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (isIP(host)) {
      const problem = addressProblem(host, policy);
      if (problem) return Promise.reject(Object.assign(new Error(`Refused: ${host}: ${problem}`), { code: "EREFUSEDADDRESS" }));
    }
    const lookup = (hostname, options, callback) => {
      const opts = typeof options === "object" && options ? options : {};
      Promise.resolve()
        .then(() => this.#resolve(hostname))
        .then(
          (answer) => {
            const all = (answer ?? []).map((a) => (typeof a === "string" ? { address: a, family: isIP(a) } : { address: a?.address, family: a?.family ?? isIP(a?.address ?? "") })).filter((a) => isIP(a.address ?? ""));
            if (!all.length) return callback(Object.assign(new Error(`${hostname} does not resolve`), { code: "ENOTFOUND" }));
            for (const a of all) {
              const problem = addressProblem(a.address, { ...policy, local });
              if (problem) return callback(Object.assign(new Error(`Refused: ${hostname} (${a.address}): ${problem}`), { code: "EREFUSEDADDRESS" }));
            }
            const family = opts.family === 4 || opts.family === 6 ? opts.family : 0;
            const usable = family ? all.filter((a) => a.family === family) : all;
            if (!usable.length) return callback(Object.assign(new Error(`${hostname} has no IPv${family} address`), { code: "ENOTFOUND" }));
            return opts.all ? callback(null, usable) : callback(null, usable[0].address, usable[0].family);
          },
          (error) => callback(error),
        );
    };
    return new Promise((resolve, reject) => {
      const client = url.protocol === "https:" ? https : http;
      const req = client.request(url, { method: "POST", headers, agent: false, lookup, signal: AbortSignal.timeout(this.#timeoutMs) }, (res) => {
        const chunks = [];
        let size = 0;
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString("utf8") });
        };
        res.on("data", (chunk) => {
          if (size < 1024) {
            chunks.push(chunk);
            size += chunk.length;
            return;
          }
          finish();
          res.destroy();
        });
        res.on("end", finish);
        res.on("close", finish);
        res.on("error", finish);
      });
      req.on("error", reject);
      req.end(body);
    });
  }

  // ---- saving ----

  #save() {
    clearTimeout(this.#saveTimer);
    this.#saveTimer = null;
    return this.#write(JSON.stringify(this.#data, null, 1));
  }

  #saveSoon() {
    if (this.#saveTimer) return;
    this.#saveTimer = setTimeout(() => {
      this.#saveTimer = null;
      this.#write(JSON.stringify(this.#data, null, 1));
    }, SAVE_MS);
    this.#saveTimer.unref?.();
  }

  /** Every console showing the webhooks reloads (a burst of deliveries is one reload). */
  #changed() {
    if (this.#changeTimer) return;
    this.#changeTimer = setTimeout(() => {
      this.#changeTimer = null;
      this.emit("change");
    }, 250);
    this.#changeTimer.unref?.();
  }

  /** The tests: no subscriptions, retries or secrets, and the defaults back. */
  async resetForTests() {
    this.stop();
    this.#data = blank();
    this.#secrets = secretsBlank();
    this.#retryDelays = RETRY_DELAYS;
    this.#timeoutMs = TIMEOUT_MS;
    this.#pauseAfter = PAUSE_AFTER;
    this.#resolve = defaultResolve;
    this.#loaded = Promise.resolve();
    await Promise.all([this.#save(), this.#writeSecrets(JSON.stringify(this.#secrets))]);
  }
}

export const webhooks = new Webhooks();
