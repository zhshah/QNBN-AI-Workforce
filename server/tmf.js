// TM Forum Open APIs over the Telecommunications edition's live records, so an operator's OSS/BSS (a CRM, an order
// manager, a network management system, a partner portal) connects to the AI workforce with the industry's standard
// contracts instead of custom glue: TMF620 product catalogue, TMF621 trouble tickets, TMF622 product orders, TMF638
// service inventory, TMF639 resource inventory, TMF642 alarms and TMF645 service qualification. They follow the TMF630
// REST guidelines (attribute filters, `fields`, `offset`/`limit` with X-Total-Count and X-Result-Count, TMF error bodies),
// and each API with events has a hub: listeners register a callback and get every event as a signed webhook (HMAC-SHA256
// over the body in X-Signature-256). A TMF642 alarm from an NMS starts the matching runbook at once, as an SMS alarm does.
// A TMF622 product order is a new order for the order intake (Admin › Processes › New orders, server/order-intake.js): it
// starts the process for new orders, or, when that way in is switched off, is refused with the reason.
//
// A connector key acts as the person who created it, within that person's roles as they are now: reads need the
// operations view, new tickets, orders and alarms need "start missions", resolving a ticket needs "manage missions".
import { EventEmitter } from "node:events";
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import dns from "node:dns";
import https from "node:https";
import { isIP } from "node:net";
import path from "node:path";
import { access } from "./access.js";
import { config } from "./config.js";
import { callbackBase, callbackDiffers, consoleBase } from "./addresses.js";
import { industry } from "./industry.js";
import { NETWORK, networkTwin } from "./network-twin.js";
import { networkAlarms } from "./network-alarms.js";
import { qnbn } from "./qnbn.js";
import { agentLabel } from "./qnbn-commercial.js";
import { addWorkingDays, CLIENTS, PRODUCTS, SLA } from "./qnbn-data.js";
import { readJson, writeQueue } from "./store.js";

// TMF_FILE: a different file for the listeners and deliveries (the tests use a temporary one).
const FILE = process.env.TMF_FILE || path.join(import.meta.dirname, "..", "data", "tmf.json");
const ROOT = "/tmf-api";
const MAX_LISTENERS = 20;
const MAX_LOG = 100;
const RETRY_MS = 10_000;
const PAUSE_AFTER = 20;
const SANDBOX = "urn:al-thuraya:sandbox-listener";

export const TMF_APIS = [
  { key: "productCatalog", id: "TMF620", name: "Product Catalog Management", path: "productCatalogManagement/v4", resource: "productOffering", ops: ["GET"], events: [] },
  { key: "troubleTicket", id: "TMF621", name: "Trouble Ticket", path: "troubleTicket/v4", resource: "troubleTicket", ops: ["GET", "POST", "PATCH"], events: ["TroubleTicketCreateEvent", "TroubleTicketResolvedEvent"] },
  { key: "productOrder", id: "TMF622", name: "Product Ordering", path: "productOrderingManagement/v4", resource: "productOrder", ops: ["GET", "POST"], events: ["ProductOrderCreateEvent", "ProductOrderAttributeValueChangeEvent", "ProductOrderStateChangeEvent"] },
  { key: "service", id: "TMF638", name: "Service Inventory", path: "serviceInventory/v4", resource: "service", ops: ["GET"], events: [] },
  { key: "resource", id: "TMF639", name: "Resource Inventory", path: "resourceInventoryManagement/v4", resource: "resource", ops: ["GET"], events: [] },
  { key: "alarm", id: "TMF642", name: "Alarm Management", path: "alarmManagement/v4", resource: "alarm", ops: ["GET", "POST"], events: ["AlarmCreateEvent"] },
  { key: "serviceQualification", id: "TMF645", name: "Service Qualification", path: "serviceQualificationManagement/v4", resource: "checkServiceQualification", ops: ["GET", "POST"], events: [] },
];
const API_BY_PATH = Object.fromEntries(TMF_APIS.map((a) => [a.path, a]));
const API_BY_KEY = Object.fromEntries(TMF_APIS.map((a) => [a.key, a]));

const RESERVED = new Set(["fields", "offset", "limit", "sort", "depth", "expand"]);
const SEVERITY = { P1: "Critical", P2: "Major", P3: "Minor", P4: "Minor" };
const PRIORITY_OF = { critical: "P1", major: "P2", minor: "P3", warning: "P4", low: "P4" };
const ALARM_SEVERITIES = ["critical", "major", "minor", "warning", "indeterminate"];
const SITE_KIND = { co: "Central office", pop: "Point of presence", landing: "Cable landing station", cls: "Cable landing station", venue: "Customer premises", dc: "Data centre" };

const clip = (text, max) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, max);
// A request's own values only: a string or a number as text (never an object's "[object Object]"), objects, lists.
const text = (v, max) => (typeof v === "string" || typeof v === "number" ? clip(v, max) : "");
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const objects = (v) => (Array.isArray(v) ? v.filter(isObj) : []);
// A lookup by a caller's key: own entries only ("constructor" or "__proto__" are not products or priorities).
const own = (table, key) => (typeof key === "string" && Object.hasOwn(table, key) ? table[key] : undefined);
const lower = (v) => String(v ?? "").toLowerCase();
const iso = (v) => {
  if (v == null || v === "") return undefined;
  const ms = typeof v === "number" ? v : Date.parse(v);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
};
const money = (value) => ({ dutyFreeAmount: { unit: "QAR", value: Math.round(value ?? 0) } });
const words = (camel) => String(camel ?? "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").toLowerCase();
const failure = (status, reason, message) => ({ status, headers: {}, body: { code: String(status), reason, message, status: String(status), "@type": "Error" } });
const intOf = (v, fallback, lo, hi) => {
  const n = Number.parseInt(String(v ?? ""), 10);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
};

/** Drops empty attributes (undefined, null, empty lists) at every level, as TMF payloads leave them out. */
function clean(v) {
  if (Array.isArray(v)) return v.map(clean);
  if (!v || typeof v !== "object") return v;
  return Object.fromEntries(
    Object.entries(v)
      .filter(([, x]) => x !== undefined && x !== null && !(Array.isArray(x) && !x.length))
      .map(([k, x]) => [k, clean(x)]),
  );
}

/** Every value at a dotted attribute path, through lists: `relatedParty.id` on a ticket gives each party's id. */
function valuesAt(obj, keys) {
  let level = [obj];
  for (const k of keys) level = level.flatMap((v) => (Array.isArray(v) ? v : [v])).map((v) => (isObj(v) && Object.hasOwn(v, k) ? v[k] : undefined)).filter((v) => v !== undefined && v !== null);
  return level.flatMap((v) => (Array.isArray(v) ? v : [v]));
}

/** TMF630 attribute filters: `status=resolved`, `relatedParty.id=ACC-QIIB`, a comma for alternatives. */
const matches = (item, query) =>
  Object.entries(query).every(([key, raw]) => {
    if (RESERVED.has(key)) return true;
    const wanted = String(Array.isArray(raw) ? raw.join(",") : raw).toLowerCase().split(",").map((s) => s.trim()).filter(Boolean);
    if (!wanted.length) return true;
    return valuesAt(item, key.split(".")).some((v) => wanted.includes(String(v).toLowerCase()));
  });

/** TMF630 `fields`: the attributes asked for, with id, href and @type always. */
function select(item, fields) {
  if (!fields) return item;
  const keep = new Set(["id", "href", "@type", ...String(fields).split(",").map((f) => f.trim().split(".")[0]).filter(Boolean)]);
  return Object.fromEntries(Object.entries(item).filter(([k]) => keep.has(k)));
}

function list(items, query) {
  const filtered = items.filter((x) => matches(x, query));
  const offset = intOf(query.offset, 0, 0, 1_000_000);
  const limit = intOf(query.limit, 20, 1, 100);
  const out = filtered.slice(offset, offset + limit).map((x) => select(x, query.fields));
  return { status: 200, headers: { "X-Total-Count": String(filtered.length), "X-Result-Count": String(out.length) }, body: out };
}

const one = (item, query) => (item ? { status: 200, headers: {}, body: select(item, query.fields) } : null);

/** A customer a TMF caller names: its account ID, or its name or short name exactly (case-insensitive). */
function clientNamed(who) {
  const w = lower(who).trim();
  return w ? (CLIENTS.find((c) => lower(c.id) === w || lower(c.name) === w || lower(c.short) === w) ?? null) : null;
}

// ---------- callbacks: only public https addresses (no metadata service, no private network) ----------

/** Private, loopback, link-local, shared, documentation, benchmarking, multicast and reserved IPv4 (and anything unreadable). */
function privateV4(a) {
  const o = String(a).split(".").map((x) => (/^\d{1,3}$/.test(x) ? Number(x) : NaN));
  if (o.length !== 4 || o.some((x) => !(x >= 0 && x <= 255))) return true;
  const [x, y, z] = o;
  return x === 0 || x === 10 || x === 127 || (x === 100 && y >= 64 && y <= 127) || (x === 169 && y === 254) || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 0 && (z === 0 || z === 2)) || (x === 192 && y === 168) || (x === 198 && (y === 18 || y === 19)) || (x === 198 && y === 51 && z === 100) || (x === 203 && y === 0 && z === 113) || x >= 224;
}

/** An IPv6 address as its eight 16-bit words (a trailing dotted IPv4 and a zone id allowed), or null. */
function ipv6Words(address) {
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

/** Whether an IPv6 address is private, or carries a private IPv4 address inside it (mapped, NAT64, 6to4). */
function privateV6(address) {
  const w = ipv6Words(address);
  if (!w) return true;
  const zero = (from, to) => w.slice(from, to).every((x) => x === 0);
  const v4 = (hi, lo) => `${w[hi] >> 8}.${w[hi] & 255}.${w[lo] >> 8}.${w[lo] & 255}`;
  if (zero(0, 5) && w[5] === 0xffff) return privateV4(v4(6, 7)); // ::ffff:a.b.c.d
  if (zero(0, 6)) return true; // ::, ::1, ::a.b.c.d
  if (zero(0, 4) && w[4] === 0xffff && w[5] === 0) return true; // ::ffff:0:a.b.c.d
  if (w[0] === 0x64 && w[1] === 0xff9b) return w[2] !== 0 || !zero(3, 6) || privateV4(v4(6, 7)); // NAT64
  if (w[0] === 0x2002) return privateV4(v4(1, 2)); // 6to4
  if (w[0] === 0x2001 && (w[1] === 0 || w[1] === 0xdb8)) return true; // Teredo, documentation
  if (w[0] === 0x100 && zero(1, 4)) return true; // discard-only
  return (w[0] & 0xfe00) === 0xfc00 || (w[0] & 0xffc0) === 0xfe80 || (w[0] & 0xffc0) === 0xfec0 || (w[0] & 0xff00) === 0xff00;
}

/** Whether a resolved or literal address must not be called (anything that is not a plain public address). */
export function privateAddress(address) {
  const a = String(address ?? "").replace(/^\[|\]$/g, "");
  return isIP(a) === 4 ? privateV4(a) : isIP(a) === 6 ? privateV6(a) : true;
}

/**
 * DNS for a webhook delivery: every address the name resolves to must be public, and the connection is made to one of
 * those very addresses, so a name that answers differently on the second lookup (DNS rebinding) cannot reach inside.
 */
export function publicLookup(hostname, options, callback) {
  const opts = typeof options === "object" && options ? options : {};
  dns.lookup(hostname, { family: opts.family ?? 0, ...(opts.hints ? { hints: opts.hints } : {}), all: true }, (error, addresses) => {
    if (error) return callback(error);
    if (!addresses?.length || addresses.some(({ address }) => privateAddress(address))) return callback(Object.assign(new Error("The callback must be a public address"), { code: "EPRIVATEADDRESS" }));
    return opts.all ? callback(null, addresses) : callback(null, addresses[0].address, addresses[0].family);
  });
}

/**
 * Why a callback URL cannot be used, or null: https on 443 or 8443, a public host, no credentials in it. `resolve`
 * looks the name up too (at registration, for a clear answer); a delivery checks the addresses as it connects.
 */
export async function callbackProblem(url, { resolve = true } = {}) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return "The callback is not a URL";
  }
  if (u.protocol !== "https:") return "The callback must be an https:// URL";
  if (u.username || u.password) return "The callback must not carry a user name or password";
  if (u.port && !["443", "8443"].includes(u.port)) return "The callback must use port 443 or 8443";
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host)) return privateAddress(host) ? "The callback must be a public address" : null;
  if (/^(localhost|.+\.localhost|.+\.local|.+\.internal|.+\.home\.arpa)$/i.test(host) || !host.includes(".")) return "The callback must be a public address";
  if (!resolve) return null;
  let addresses;
  try {
    addresses = await dns.promises.lookup(host, { all: true });
  } catch {
    return `The callback's host ${host} does not resolve`;
  }
  if (!addresses.length || addresses.some(({ address }) => privateAddress(address))) return "The callback must be a public address";
  return null;
}

/** POSTs a JSON body over https to a public address (checked as it connects), no redirects; resolves with the status. */
function postJson(url, body, headers, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const req = https.request(url, { method: "POST", headers: { ...headers, "Content-Length": Buffer.byteLength(body) }, agent: false, lookup: publicLookup, signal: AbortSignal.timeout(timeoutMs) }, (res) => {
      resolve(res.statusCode ?? 0);
      res.destroy();
    });
    req.on("error", reject);
    req.end(body);
  });
}

const sign = (secret, body) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
const hostOf = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

class TmfGateway extends EventEmitter {
  #state = { listeners: [], deliveries: [], receipts: [], qualifications: [] };
  #calls = [];
  #write = writeQueue(FILE, "tmf");
  #started = false;
  // The order intake (server/order-intake.js): whether new product orders are taken now, and the process each one starts.
  #intake = null;

  get enabled() {
    return industry.active().id === "telecom";
  }

  /** The order intake's hook: { open() → { ok, reason }, placed(order) → { note } } (Admin › Processes › New orders). */
  useIntake(hook) {
    this.#intake = hook ?? null;
  }

  /** Where the links in pushed events point: the address listeners (public systems, by rule) reach the app on. */
  get #origin() {
    return callbackBase();
  }

  async load() {
    const data = await readJson(FILE).catch(() => null);
    if (data) this.#state = { listeners: Array.isArray(data.listeners) ? data.listeners : [], deliveries: data.deliveries ?? [], receipts: data.receipts ?? [], qualifications: data.qualifications ?? [] };
    // The built-in sandbox listener takes every event, so the deliveries can be seen end to end before any OSS connects.
    for (const api of TMF_APIS.filter((a) => a.events.length)) {
      if (!this.#state.listeners.some((l) => l.api === api.key && l.callback === SANDBOX)) this.#state.listeners.push(this.#listener(api.key, SANDBOX, "", "Built in"));
    }
    this.#save();
  }

  start() {
    if (this.#started) return;
    this.#started = true;
    qnbn.on("ticket", ({ type, ticket }) => {
      if (!this.enabled || !ticket?.id) return;
      const t = qnbn.ticket(ticket.id) ?? ticket;
      this.#publish("troubleTicket", type === "resolved" ? "TroubleTicketResolvedEvent" : "TroubleTicketCreateEvent", "troubleTicket", this.#ticket(t, this.#origin), `${t.id} · ${clip(t.title, 90)}`);
    });
    qnbn.on("order", ({ type, order }) => {
      if (!this.enabled || !order?.id) return;
      const kind = type === "opened" ? "ProductOrderCreateEvent" : type === "completed" ? "ProductOrderStateChangeEvent" : "ProductOrderAttributeValueChangeEvent";
      this.#publish("productOrder", kind, "productOrder", this.#order(order, this.#origin), `${order.id} · ${type === "opened" ? clip(order.title, 90) : `now ${order.stage}`}`);
    });
    networkAlarms.on("alarm", (alarm) => {
      if (!this.enabled || alarm.edition !== "telecom") return;
      this.#publish("alarm", "AlarmCreateEvent", "alarm", this.#alarm(alarm, this.#origin), `${alarm.severityLabel} · ${clip(alarm.text, 90)}`);
    });
  }

  reset() {
    Object.assign(this.#state, { deliveries: [], receipts: [], qualifications: [] });
    for (const l of this.#state.listeners) Object.assign(l, { delivered: 0, failed: 0, failures: 0, paused: false, lastStatus: null, lastAt: null });
    this.#calls = [];
    this.#save();
  }

  #save() {
    this.#write(JSON.stringify({ version: 1, ...this.#state }, null, 1)).catch((error) => console.warn("[tmf] save:", error.message));
  }

  #listener(api, callback, query, createdBy) {
    return { id: `HUB-${randomBytes(3).toString("hex").toUpperCase()}`, api, callback, query: clip(query, 300), secret: randomBytes(24).toString("base64url"), createdAt: new Date().toISOString(), createdBy, delivered: 0, failed: 0, failures: 0, paused: false, lastStatus: null, lastAt: null };
  }

  // ---------- the request ----------

  /**
   * One TMF API call: `path` after /tmf-api, the parsed query, the JSON body, who acts (identity and the key's scope)
   * and the origin for the hrefs. Returns { status, headers, body } (no body for 204).
   */
  async handle({ method, path: p, query = {}, body = null, identity, scope = "read", caller = null, origin = this.#origin }) {
    const started = Date.now();
    const where = String(p ?? "/");
    let r;
    try {
      r = await this.#route(String(method).toUpperCase(), where, query ?? {}, body, { identity, scope, caller, origin });
    } catch (error) {
      r = error.status && error.status < 500 ? failure(error.status, error.status === 404 ? "Not found" : "Bad request", error.message) : failure(500, "Internal error", "The request could not be completed right now");
      if (!error.status || error.status >= 500) console.error("[tmf] request failed:", error.message);
    }
    const api = TMF_APIS.find((a) => where.startsWith(`/${a.path}/`))?.id ?? null;
    const verb = String(method).toUpperCase();
    // What a change made (a ticket, an order, an alarm): the record it created or changed, for the Integration Hub.
    const made = verb !== "GET" && r.status < 300 && r.body && typeof r.body === "object" && !Array.isArray(r.body) ? r.body : null;
    this.#calls = [{ at: new Date().toISOString(), method: verb, path: `${ROOT}${where}`.slice(0, 200), api, status: r.status, ms: Date.now() - started, caller: caller?.label ?? "unknown", via: caller?.kind ?? null, ref: made?.id ? String(made.id).slice(0, 40) : null, name: made?.name ? String(made.name).slice(0, 120) : null }, ...this.#calls].slice(0, 200);
    this.emit("call", this.#calls[0]);
    return r;
  }

  async #route(method, p, query, body, ctx) {
    const parts = p.split("/").filter(Boolean);
    if (!parts.length) return method === "GET" ? { status: 200, headers: {}, body: this.directory(ctx.origin) } : failure(405, "Method not allowed", "The directory is read only");
    const api = own(API_BY_PATH, `${parts[0]}/${parts[1]}`);
    if (!api) return failure(404, "Not found", `No TM Forum API at ${ROOT}/${parts.slice(0, 2).join("/")}: GET ${ROOT} lists them`);
    if (!this.enabled) return failure(409, "Not available in this edition", "The TM Forum Open APIs serve the Telecommunications edition: switch to it in Platform › Industry");
    const [, , resource, id, ...rest] = parts;
    if (rest.length) return failure(404, "Not found", "No such resource");
    if (resource === "hub") return this.#hub(api, method, id, body, ctx);
    if (resource !== api.resource) return failure(404, "Not found", `${api.id} serves ${ROOT}/${api.path}/${api.resource}`);
    if (!api.ops.includes(method) || (method === "PATCH" && !id) || (method === "POST" && id)) return failure(405, "Method not allowed", `${api.id} here takes ${api.ops.join(", ")}`);
    const write = method !== "GET";
    const denied = this.#denied(ctx, write ? (method === "PATCH" ? "missions.manage" : api.key === "serviceQualification" ? "view.operations" : "missions.start") : "view.operations", write && api.key !== "serviceQualification");
    if (denied) return denied;
    let decoded = null;
    try {
      decoded = id ? decodeURIComponent(id) : null;
    } catch {
      return failure(400, "Bad request", "The id in the path is not valid percent-encoding");
    }
    switch (api.key) {
      case "productCatalog":
        return decoded ? one(own(PRODUCTS, decoded) && this.#offering(decoded, ctx.origin), query) ?? failure(404, "Not found", `No product offering ${decoded}`) : list(Object.keys(PRODUCTS).map((code) => this.#offering(code, ctx.origin)), query);
      case "troubleTicket":
        if (method === "POST") return this.#openTicket(body, ctx);
        if (method === "PATCH") return this.#patchTicket(decoded, body, ctx);
        if (decoded) return one(this.#ticketById(decoded, ctx.origin), query) ?? failure(404, "Not found", `No trouble ticket ${decoded}`);
        return list(qnbn.tickets({ limit: 500 }).items.map((t) => this.#ticket(t, ctx.origin)), query);
      case "productOrder":
        if (method === "POST") return this.#placeOrder(body, ctx);
        if (decoded) return one(qnbn.order(decoded) && this.#order(qnbn.order(decoded), ctx.origin), query) ?? failure(404, "Not found", `No product order ${decoded}`);
        return list(qnbn.orders({ limit: 300 }).items.map((o) => this.#order(o, ctx.origin)), query);
      case "service": {
        const down = new Set(networkTwin.downSegments?.() ?? []);
        if (decoded) return one(qnbn.service(decoded) && this.#service(qnbn.service(decoded), ctx.origin, down), query) ?? failure(404, "Not found", `No service ${decoded}`);
        return list(qnbn.services({ limit: 2000 }).items.map((s) => this.#service(s, ctx.origin, down)), query);
      }
      case "resource": {
        const all = this.#resources(ctx.origin);
        if (decoded) return one(all.find((r) => r.id === decoded), query) ?? failure(404, "Not found", `No resource ${decoded}`);
        return list(all, query);
      }
      case "alarm":
        if (method === "POST") return this.#raiseAlarm(body, ctx);
        if (decoded) return one(this.#alarms(ctx.origin).find((a) => a.id === decoded), query) ?? failure(404, "Not found", `No alarm ${decoded}`);
        return list(this.#alarms(ctx.origin), query);
      case "serviceQualification":
        if (method === "POST") return this.#qualify(body, ctx);
        if (decoded) return one(this.#state.qualifications.find((q) => q.id === decoded), query) ?? failure(404, "Not found", `No service qualification ${decoded}`);
        return list(this.#state.qualifications, query);
      default:
        return failure(404, "Not found", "No such resource");
    }
  }

  /** Null when allowed; otherwise the 403 with the reason (the key may only read, or its person lacks the permission). */
  #denied({ identity, scope }, permission, changes) {
    if (changes && scope !== "act") return failure(403, "Forbidden", "This connector key may only read: changes need a key that may ask and act");
    const check = access.check(identity ?? { kind: "anonymous" }, permission);
    return check.ok ? null : failure(403, "Forbidden", check.message);
  }

  #by(ctx) {
    return ctx.caller?.label ?? ctx.identity?.name ?? "A connected system";
  }

  #audit(ctx, action, target, detail) {
    try {
      access.audit(ctx.identity, { category: "Integrations", action, target, detail: `${ctx.caller?.label ?? "TMF API"}: ${detail}` });
    } catch (error) {
      console.warn("[tmf] audit:", error.message);
    }
  }

  // ---------- TMF620 product catalogue ----------

  #offering(code, origin) {
    const p = PRODUCTS[code];
    const prices = [];
    if (p.mrc) p.bands.forEach((b, i) => prices.push({ name: `First connection, ${i === 0 ? `under ${b} km` : `${p.bands[i - 1]} to ${b} km`}`, priceType: "recurring", recurringChargePeriodType: "month", price: money(p.mrc.first[i]) }));
    else if (p.perHome) prices.push({ name: "Per home connected", priceType: "recurring", recurringChargePeriodType: "month", price: money(p.perHome) });
    else prices.push({ name: "Monthly charge", priceType: "recurring", recurringChargePeriodType: "month", price: money(p.flat) });
    if (p.nrc) prices.push({ name: "Set-up (ordinary provisioning)", priceType: "oneTime", price: money(p.nrc) });
    return clean({
      id: code,
      href: `${origin}${ROOT}/productCatalogManagement/v4/productOffering/${encodeURIComponent(code)}`,
      name: p.name,
      description: `${p.family} · tariff ${p.tariff}${p.demo ? " (demonstration price list)" : " (CRA-approved)"}`,
      version: "1.0",
      lifecycleStatus: "Launched",
      isBundle: false,
      isSellable: true,
      category: [{ id: p.family.toLowerCase().replace(/\W+/g, "-"), name: p.family }],
      productSpecification: { id: code, name: p.name },
      productOfferingPrice: prices,
      prodSpecCharValueUse: p.fibres ? [{ name: "fibres", valueType: "integer", productSpecCharacteristicValue: [{ value: p.fibres }] }] : null,
      "@type": "ProductOffering",
    });
  }

  // ---------- TMF621 trouble tickets ----------

  #ticketById(id, origin) {
    const t = qnbn.ticket(id);
    return t ? this.#ticket(t, origin) : null;
  }

  #ticket(t, origin) {
    const resolved = t.status === "resolved";
    return clean({
      id: t.id,
      href: `${origin}${ROOT}/troubleTicket/v4/troubleTicket/${encodeURIComponent(t.id)}`,
      name: t.title,
      description: t.description || null,
      severity: SEVERITY[t.priority] ?? "Minor",
      priority: t.priority,
      ticketType: t.outage ? "Outage" : "Fault",
      status: resolved ? "resolved" : t.status === "open" ? "inProgress" : t.status,
      creationDate: iso(t.openedAt),
      lastUpdate: iso(t.restoredAt ?? t.openedAt),
      expectedResolutionDate: iso(t.frtDueAt),
      resolutionDate: resolved ? iso(t.restoredAt) : null,
      statusChangeReason: resolved ? t.resolution : null,
      channel: t.detectedBy ? { name: t.detectedBy } : null,
      relatedParty: [{ id: t.client, name: t.clientName ?? null, role: "customer", "@referredType": "Organization" }],
      relatedEntity: [
        t.service && { id: t.service, href: `${origin}${ROOT}/serviceInventory/v4/service/${encodeURIComponent(t.service)}`, role: "affectedService", "@referredType": "Service" },
        t.segment && { id: t.segment, href: `${origin}${ROOT}/resourceInventoryManagement/v4/resource/${encodeURIComponent(t.segment)}`, role: "affectedResource", "@referredType": "PhysicalResource" },
        t.incident && { id: t.incident, role: "majorIncident", "@referredType": "Incident" },
      ].filter(Boolean),
      troubleTicketCharacteristic: [
        { name: "cause", value: t.causeLabel },
        { name: "slaProfile", value: t.slaProfile },
        { name: "firstResponseTargetHours", value: t.frtTargetHours },
        resolved ? { name: "restoreHours", value: t.frtHours } : null,
        resolved ? { name: "slaBreached", value: Boolean(t.breach) } : null,
        t.creditQar ? { name: "serviceCreditQar", value: t.creditQar } : null,
        t.owner ? { name: "aiOwner", value: agentLabel(t.owner, industry.active().agents) } : null,
      ].filter((c) => c && c.value != null),
      "@type": "TroubleTicket",
    });
  }

  async #openTicket(body, ctx) {
    const b = isObj(body) ? body : {};
    const entities = objects(b.relatedEntity);
    const serviceRef = entities.find((e) => /service/i.test(`${text(e["@referredType"], 40)} ${text(e.role, 40)}`)) ?? entities[0];
    const service = text(serviceRef?.id, 40);
    if (!service) return failure(400, "Missing attribute", "relatedEntity needs the affected service: { \"id\": \"QN-P2P-10001\", \"@referredType\": \"Service\" }");
    const name = text(b.name, 200);
    const description = text(b.description, 800);
    if ((name || description).length < 4) return failure(400, "Missing attribute", "name (or description) says what is wrong");
    if (!qnbn.service(service)) return failure(404, "Not found", `No service ${service}`);
    const given = text(b.priority, 4).toUpperCase();
    const priority = /^P[1-4]$/.test(given) ? given : /^[1-4]$/.test(given) ? `P${given}` : (own(PRIORITY_OF, lower(text(b.severity, 20))) ?? "P3");
    const words = `${name} ${description}`.toLowerCase();
    const cause = /excavat|dig|cut\b|severed/.test(words) ? "excavation" : /water|humid|flood/.test(words) ? "water" : /power|mains|battery|generator/.test(words) ? "power" : /patch|connector|odf/.test(words) ? "odf" : /rodent/.test(words) ? "rodent" : "splice";
    const channel = isObj(b.channel) ? text(b.channel.name, 60) : "";
    const t = await qnbn.openTicket({ service, priority, title: name || clip(description, 200), description, cause, detectedBy: `${channel || this.#by(ctx)} (TMF621)`, by: this.#by(ctx) });
    this.#audit(ctx, "TMF621 trouble ticket opened", t.id, `${priority} on ${service}: ${clip(name || description, 120)}`);
    const out = this.#ticketById(t.id, ctx.origin);
    return { status: 201, headers: { Location: out.href }, body: out };
  }

  async #patchTicket(id, body, ctx) {
    if (!qnbn.ticket(id)) return failure(404, "Not found", `No trouble ticket ${id}`);
    const b = isObj(body) ? body : {};
    const status = text(b.status, 20);
    if (!["resolved", "closed"].includes(status)) return failure(400, "Unsupported change", "PATCH takes { \"status\": \"resolved\", \"statusChangeReason\": \"…\" }: the AI workforce runs every other step itself");
    const reason = text(b.statusChangeReason, 300) || text(b.resolution, 300);
    await qnbn.resolveTicket(id, { resolution: reason || null, by: this.#by(ctx) });
    this.#audit(ctx, "TMF621 trouble ticket resolved", id, reason || "resolved");
    return { status: 200, headers: {}, body: this.#ticketById(id, ctx.origin) };
  }

  // ---------- TMF622 product orders ----------

  #order(o, origin) {
    const state = o.status === "completed" ? "completed" : o.status === "cancelled" ? "cancelled" : o.stage === "Received" ? "acknowledged" : "inProgress";
    const prices = [
      { name: "Monthly recurring charge", priceType: "recurring", recurringChargePeriod: "month", price: money(o.mrc) },
      { name: "Set-up and patching", priceType: "oneTime", price: money(o.nrc) },
    ];
    return clean({
      id: o.id,
      href: `${origin}${ROOT}/productOrderingManagement/v4/productOrder/${encodeURIComponent(o.id)}`,
      externalId: o.externalId ?? null,
      description: o.title,
      category: PRODUCTS[o.product]?.family ?? null,
      state,
      orderDate: iso(o.orderedAt),
      requestedCompletionDate: iso(o.committedAt),
      expectedCompletionDate: iso(o.committedAt),
      completionDate: iso(o.rfsAt),
      channel: o.channel ? [{ name: o.channel }] : null,
      relatedParty: [{ id: o.client, name: o.clientName ?? null, role: "customer", "@referredType": "Organization" }],
      productOrderItem: [
        {
          id: "1",
          action: "add",
          quantity: o.connections ?? 1,
          state,
          productOffering: { id: o.product, name: o.productName ?? PRODUCTS[o.product]?.name, href: `${origin}${ROOT}/productCatalogManagement/v4/productOffering/${encodeURIComponent(o.product)}` },
          product: { id: o.service ?? null, href: o.service ? `${origin}${ROOT}/serviceInventory/v4/service/${encodeURIComponent(o.service)}` : null, place: [{ id: o.aEnd, role: "A-end" }, { id: o.bEnd, role: "B-end" }] },
          itemPrice: prices,
        },
      ],
      orderTotalPrice: prices,
      milestone: (o.stages ?? []).map((s) => ({ name: s.stage, milestoneDate: iso(s.at), status: "completed" })),
      note: o.atRisk ? [{ text: "Permits on the route may move the supply date; the AI workforce is watching them", author: "QNBN" }] : null,
      "@type": "ProductOrder",
    });
  }

  async #placeOrder(body, ctx) {
    // Admin › Processes › New orders may close this way in: the BSS is told why.
    const open = this.#intake?.open?.() ?? { ok: true };
    if (!open.ok) return failure(403, "Forbidden", open.reason);
    const b = isObj(body) ? body : {};
    const party = objects(b.relatedParty).find((x) => !text(x.role, 40) || /customer|buyer/i.test(text(x.role, 40)));
    const who = text(party?.id, 80) || text(party?.name, 160);
    if (!who) return failure(400, "Missing attribute", "relatedParty needs the customer: { \"id\": \"ACC-QIIB\", \"role\": \"customer\" }");
    const client = clientNamed(who);
    if (!client) return failure(400, "Unknown customer", `No QNBN client ${who}: use its account ID (ACC-…) or its exact name`);
    const items = Array.isArray(b.productOrderItem) ? b.productOrderItem : [];
    if (items.length !== 1 || !isObj(items[0])) return failure(400, "Unsupported order", "Send one productOrderItem per order (each becomes its own QNBN service order)");
    const item = items[0];
    const product = text(isObj(item.productOffering) ? item.productOffering.id : "", 20);
    if (!own(PRODUCTS, product)) return failure(400, "Unknown product offering", `productOffering.id must be one of ${Object.keys(PRODUCTS).join(", ")} (GET ${ROOT}/productCatalogManagement/v4/productOffering)`);
    const places = objects(isObj(item.product) ? item.product.place : null);
    const end = (re, i) => {
      const place = places.find((x) => re.test(text(x.role, 20))) ?? places[i];
      return text(place?.id, 80) || text(place?.name, 80);
    };
    const from = end(/^(a([ -]?end)?|from|source|origin)$/i, 0);
    const to = end(/^(b([ -]?end)?|to|destination)$/i, 1);
    if (!from || !to) return failure(400, "Missing attribute", "product.place needs the two ends: [{ \"id\": \"CO-WB\", \"role\": \"A-end\" }, { \"id\": \"DECC\", \"role\": \"B-end\" }]");
    const o = await qnbn.createOrder({ client: client.id, product, from, to, connections: intOf(item.quantity, 1, 1, 24), title: text(b.description, 200), by: this.#by(ctx), channel: `${ctx.caller?.label ?? "OSS/BSS"} (TMF622)`, externalId: text(b.externalId, 60) || null });
    this.#audit(ctx, "TMF622 product order placed", o.id, `${o.clientName}: ${product} ${from} ↔ ${to}`);
    // The order intake starts the process for new orders on it; the order stands whatever happens to that.
    const taken = await Promise.resolve(this.#intake?.placed?.(o)).catch((error) => ({ note: `The order is in QNBN's records; its process did not start: ${clip(error.message, 160)}` }));
    const out = this.#order(o, ctx.origin);
    if (taken?.note) out.note = [...(out.note ?? []), { text: taken.note, author: "QNBN AI workforce" }];
    return { status: 201, headers: { Location: out.href }, body: out };
  }

  // ---------- TMF638 service inventory ----------

  #service(s, origin, down) {
    const onPath = (s.path ?? []).some((x) => down.has(x));
    const protectedUp = (s.protection ?? []).length > 0 && !(s.protection ?? []).some((x) => down.has(x));
    const operating = s.status !== "active" ? null : onPath ? (protectedUp ? "degraded" : "failed") : "running";
    return clean({
      id: s.id,
      href: `${origin}${ROOT}/serviceInventory/v4/service/${encodeURIComponent(s.id)}`,
      name: s.name,
      serviceType: s.product,
      category: PRODUCTS[s.product]?.family ?? null,
      state: { active: "active", pending: "designed", ceased: "terminated" }[s.status] ?? "inactive",
      operatingStatus: operating,
      isServiceEnabled: s.status === "active",
      startDate: iso(s.activatedOn),
      endDate: iso(s.ceasedOn),
      relatedParty: [{ id: s.client, name: s.clientName ?? null, role: "customer", "@referredType": "Organization" }],
      place: [s.aEnd && { id: s.aEnd, role: "A-end" }, s.bEnd && { id: s.bEnd, role: "B-end" }].filter(Boolean),
      supportingResource: [...(s.path ?? []).map((id) => ({ id, role: "primary path" })), ...(s.protection ?? []).map((id) => ({ id, role: "diverse path" }))].map((r) => ({ ...r, href: `${origin}${ROOT}/resourceInventoryManagement/v4/resource/${encodeURIComponent(r.id)}`, "@referredType": "PhysicalResource" })),
      serviceCharacteristic: [
        { name: "criticality", value: s.criticality },
        { name: "slaProfile", value: s.sla },
        { name: "fibres", value: s.fibres },
        { name: "routeKm", value: s.routeKm },
        { name: "monthlyChargeQar", value: s.mrc },
      ].filter((c) => c.value != null),
      "@type": "Service",
    });
  }

  // ---------- TMF639 resource inventory ----------

  #resources(origin) {
    const states = networkTwin.states({ segments: NETWORK.segments.map((s) => s.id), sites: NETWORK.sites.map((s) => s.id) });
    const href = (id) => `${origin}${ROOT}/resourceInventoryManagement/v4/resource/${encodeURIComponent(id)}`;
    const sites = NETWORK.sites.map((s) => {
      const st = states.sites[s.id] ?? {};
      return clean({
        id: s.id,
        href: href(s.id),
        name: s.name,
        description: s.detail ?? null,
        category: SITE_KIND[s.kind] ?? s.kind,
        resourceStatus: "available",
        operationalState: st.status && st.status !== "ok" ? "disable" : "enable",
        administrativeState: "unlocked",
        usageState: "active",
        place: { geographicLocation: { geometryType: "point", geometry: [{ x: String(s.lon), y: String(s.lat) }] } },
        resourceCharacteristic: [{ name: "status", value: st.status ?? "ok" }, st.power ? { name: "power", value: st.power } : null].filter(Boolean),
        "@type": "PhysicalResource",
      });
    });
    const cables = NETWORK.segments.map((s) => {
      const st = states.segments[s.id] ?? {};
      return clean({
        id: s.id,
        href: href(s.id),
        name: s.name,
        category: "Fibre cable",
        resourceStatus: "available",
        operationalState: st.status && st.status !== "ok" ? "disable" : "enable",
        administrativeState: "unlocked",
        usageState: st.lit ? "active" : "idle",
        resourceCharacteristic: [
          { name: "status", value: st.status ?? "ok" },
          { name: "fibres", value: s.fibres },
          { name: "litFibres", value: st.lit },
          { name: "lengthKm", value: s.lengthKm },
          { name: "tier", value: s.tier },
          { name: "ring", value: s.ring },
          { name: "circuits", value: st.circuits },
          { name: "criticalCircuits", value: st.critical },
          { name: "faultKm", value: st.faultKm },
        ].filter((c) => c.value != null),
        resourceRelationship: [
          { relationshipType: "connectsTo", resource: { id: s.from, href: href(s.from) } },
          { relationshipType: "connectsTo", resource: { id: s.to, href: href(s.to) } },
        ],
        "@type": "PhysicalResource",
      });
    });
    return [...sites, ...cables];
  }

  // ---------- TMF642 alarms ----------

  #alarms(origin) {
    return (networkAlarms.view().recent ?? []).map((a) => this.#alarm(a, origin));
  }

  #alarm(a, origin) {
    // An alarm raised through TMF642 keeps what the NMS declared (on the alarm itself, so its event carries it too).
    const extra = isObj(a.meta) ? a.meta : {};
    const object = extra.alarmedObject ?? [...NETWORK.segments, ...NETWORK.sites].find((x) => a.text.toUpperCase().includes(x.id.toUpperCase()))?.id ?? null;
    const said = a.text.toLowerCase();
    const type = extra.alarmType ?? (/temperature|cooling|humid|water|flood/.test(said) ? "environmentalAlarm" : /power|generator|rectifier|battery|crac|mains/.test(said) ? "equipmentAlarm" : /login|intrusion|siem|jump host/.test(said) ? "securityServiceOrMechanismViolation" : "communicationsAlarm");
    const acknowledged = ["started", "joined"].includes(a.status);
    return clean({
      id: a.id,
      href: `${origin}${ROOT}/alarmManagement/v4/alarm/${encodeURIComponent(a.id)}`,
      externalAlarmId: extra.externalAlarmId ?? null,
      alarmType: type,
      perceivedSeverity: extra.perceivedSeverity ?? a.severity,
      probableCause: extra.probableCause ?? null,
      specificProblem: extra.specificProblem ?? a.text,
      state: "raised",
      ackState: acknowledged ? "acknowledged" : "unacknowledged",
      ackSystemId: acknowledged ? "Al Thuraya AI Workforce" : null,
      alarmRaisedTime: iso(extra.raisedAt ?? a.at),
      alarmReportingTime: iso(a.at),
      sourceSystemId: extra.sourceSystemId ?? a.from ?? a.channelLabel,
      alarmedObject: object ? { id: object, href: `${origin}${ROOT}/resourceInventoryManagement/v4/resource/${encodeURIComponent(object)}`, "@referredType": "PhysicalResource" } : null,
      comment: a.statusText ? [{ comment: a.statusText, time: iso(a.at), systemId: "Al Thuraya AI Workforce" }] : null,
      // What the AI workforce did with it: the runbook it started (or joined) and the mission to follow.
      workforce: a.scenarioName ? { runbook: a.scenarioName, missionId: a.missionId, agent: agentLabel(a.agent, industry.active().agents), status: a.status } : null,
      "@type": a.scenarioName ? "AiWorkforceAlarm" : "Alarm",
      "@baseType": a.scenarioName ? "Alarm" : null,
    });
  }

  async #raiseAlarm(body, ctx) {
    const b = isObj(body) ? body : {};
    const severity = lower(text(b.perceivedSeverity, 20));
    if (!ALARM_SEVERITIES.includes(severity)) return failure(400, "Missing attribute", `perceivedSeverity must be one of ${ALARM_SEVERITIES.join(", ")}`);
    const object = isObj(b.alarmedObject) ? text(b.alarmedObject.id, 60) : "";
    const problem = text(b.specificProblem, 300);
    const cause = words(text(b.probableCause, 80));
    if (!problem && !cause) return failure(400, "Missing attribute", "specificProblem (or probableCause) says what the network management system saw");
    const source = text(b.sourceSystemId, 80);
    // The severity is the one the NMS declared, never a word found in its text; "indeterminate" is handled as major.
    const meta = { perceivedSeverity: severity, specificProblem: problem || null, alarmedObject: object || null, probableCause: text(b.probableCause, 80) || null, sourceSystemId: source || null, externalAlarmId: text(b.externalAlarmId, 80) || text(b.id, 80) || null, alarmType: text(b.alarmType, 60) || null, raisedAt: iso(text(b.alarmRaisedTime, 40)) ?? null };
    const said = clip(`${severity === "indeterminate" ? "" : `${severity.toUpperCase()} `}ALARM · ${[cause, problem].filter(Boolean).join(": ")}${object && !problem.toUpperCase().includes(object.toUpperCase()) ? ` · ${object}` : ""}`, 600);
    const alarm = await networkAlarms.raise({ text: said, channel: "tmf", from: source || this.#by(ctx), severity: severity === "indeterminate" ? "major" : severity, meta });
    this.#audit(ctx, "TMF642 alarm raised", alarm.id, `${alarm.severityLabel}: ${clip(said, 140)} → ${alarm.statusText}`);
    const out = this.#alarm(alarm, ctx.origin);
    return { status: 201, headers: { Location: out.href }, body: out };
  }

  // ---------- TMF645 service qualification ----------

  async #qualify(body, ctx) {
    const b = isObj(body) ? body : {};
    const items = Array.isArray(b.serviceQualificationItem) ? b.serviceQualificationItem.slice(0, 5) : [];
    if (!items.length) return failure(400, "Missing attribute", "serviceQualificationItem needs at least one item: { \"service\": { \"serviceSpecification\": { \"id\": \"P2P-2\" }, \"place\": [{ \"id\": \"CO-WB\" }, { \"id\": \"DECC\" }] } }");
    const party = objects(b.relatedParty)[0];
    const client = clientNamed(text(party?.id, 80) || text(party?.name, 160));
    const now = Date.now();
    const results = items.map((it, i) => {
      const item = isObj(it) ? it : {};
      const svc = isObj(item.service) ? item.service : {};
      const product = (isObj(svc.serviceSpecification) ? text(svc.serviceSpecification.id, 20) : "") || "P2P-2";
      const places = objects(svc.place);
      const connections = intOf(objects(svc.serviceCharacteristic).find((c) => c.name === "connections")?.value, 1, 1, 24);
      const base = { id: text(item.id, 20) || String(i + 1), state: "done", "@type": "ServiceQualificationItem" };
      if (!own(PRODUCTS, product)) return { ...base, qualificationResult: "unqualified", eligibilityUnavailabilityReason: [{ code: "unknownProduct", label: `serviceSpecification.id must be one of ${Object.keys(PRODUCTS).join(", ")}` }] };
      const [from, to] = places.slice(0, 2).map((x) => text(x.id, 80) || text(x.name, 80));
      if (!from || !to) return { ...base, qualificationResult: "unqualified", eligibilityUnavailabilityReason: [{ code: "missingPlace", label: "Give both ends in service.place" }] };
      let f;
      try {
        f = qnbn.feasibility({ from, to, product, connections, client: client?.id ?? "" });
      } catch (error) {
        return { ...base, qualificationResult: "unqualified", eligibilityUnavailabilityReason: [{ code: "invalid", label: clip(error.message, 160) }] };
      }
      if (f.error) return { ...base, qualificationResult: "unqualified", eligibilityUnavailabilityReason: [{ code: "unknownPlace", label: f.error }] };
      return clean({
        ...base,
        qualificationResult: f.feasible ? "qualified" : "unqualified",
        expectedServiceAvailabilityDate: f.feasible ? iso(addWorkingDays(now, f.readyForService ? SLA.supplyWorkingDays : 30)) : null,
        eligibilityUnavailabilityReason: f.feasible ? null : [{ code: "noRoute", label: "No route on cables that are up between the two places" }],
        service: {
          serviceSpecification: { id: product, name: PRODUCTS[product]?.name },
          place: [{ id: f.from.id, name: f.from.name, role: "A-end" }, { id: f.to.id, name: f.to.name, role: "B-end" }],
          serviceCharacteristic: [
            { name: "route", value: f.route?.names?.join(" → ") },
            { name: "routeKm", value: f.route?.km },
            { name: "diverseRoute", value: f.diverse ? f.diverse.names.join(" → ") : "none on cables that are up" },
            { name: "smallestCableFibres", value: f.smallestCableFibres },
            { name: "permitsOnRoute", value: f.permits.length },
            { name: "leadTime", value: f.leadTime },
          ].filter((c) => c.value != null),
        },
        productOfferingPrice: [
          { name: "Monthly recurring charge", priceType: "recurring", recurringChargePeriodType: "month", price: money(f.quote.mrc) },
          { name: "Set-up and patching", priceType: "oneTime", price: money(f.quote.nrc) },
        ],
      });
    });
    const id = `SQ-${randomBytes(3).toString("hex").toUpperCase()}`;
    const all = results.every((r) => r.qualificationResult === "qualified");
    const q = clean({
      id,
      href: `${ctx.origin}${ROOT}/serviceQualificationManagement/v4/checkServiceQualification/${id}`,
      description: text(b.description, 200) || null,
      checkServiceQualificationDate: new Date(now).toISOString(),
      effectiveQualificationDate: new Date(now).toISOString(),
      state: "done",
      qualificationResult: all ? "qualified" : "unqualified",
      provideAlternative: false,
      relatedParty: client ? [{ id: client.id, name: client.name, role: "customer", "@referredType": "Organization" }] : null,
      serviceQualificationItem: results,
      "@type": "CheckServiceQualification",
    });
    this.#state.qualifications = [q, ...this.#state.qualifications].slice(0, 50);
    this.#save();
    return { status: 201, headers: { Location: q.href }, body: q };
  }

  // ---------- event hubs ----------

  async #hub(api, method, id, body, ctx) {
    if (!api.events.length) return failure(404, "Not found", `${api.id} here publishes no events`);
    if (method === "GET" && !id) {
      const denied = this.#denied(ctx, "view.operations", false);
      return denied ?? { status: 200, headers: {}, body: this.#state.listeners.filter((l) => l.api === api.key).map((l) => this.#hubView(l)) };
    }
    if (method === "POST" && !id) {
      const denied = this.#denied(ctx, "integrations.manage", true);
      if (denied) return denied;
      const callback = isObj(body) ? text(body.callback, 500) : "";
      if (!callback) return failure(400, "Missing attribute", "callback is the https URL the events are posted to");
      if (callback !== SANDBOX) {
        const problem = await callbackProblem(callback);
        if (problem) return failure(400, "Invalid callback", problem);
      }
      const query = isObj(body) ? text(body.query, 300) : "";
      const same = this.#state.listeners.find((l) => l.api === api.key && l.callback === callback && l.query === query);
      if (same) return { status: 200, headers: {}, body: this.#hubView(same) };
      if (this.#state.listeners.length >= MAX_LISTENERS) return failure(409, "Too many listeners", `At most ${MAX_LISTENERS} listeners: remove one first`);
      const l = this.#listener(api.key, callback, query, this.#by(ctx));
      this.#state.listeners.push(l);
      this.#save();
      this.#audit(ctx, `${api.id} event listener registered`, l.id, `${hostOf(callback)}${query ? ` (${query})` : ""}`);
      // The signing secret is shown once, at registration.
      return { status: 201, headers: { Location: `${ctx.origin}${ROOT}/${api.path}/hub/${l.id}` }, body: { ...this.#hubView(l), secret: l.secret } };
    }
    if (method === "DELETE" && id) {
      const denied = this.#denied(ctx, "integrations.manage", true);
      if (denied) return denied;
      const i = this.#state.listeners.findIndex((l) => l.id === id && l.api === api.key);
      if (i === -1) return failure(404, "Not found", `No listener ${id}`);
      const [gone] = this.#state.listeners.splice(i, 1);
      this.#save();
      this.#audit(ctx, `${api.id} event listener removed`, gone.id, hostOf(gone.callback));
      return { status: 204, headers: {}, body: null };
    }
    return failure(405, "Method not allowed", "The hub takes POST (register), DELETE /hub/{id} (remove) and GET (list)");
  }

  #hubView(l) {
    return { id: l.id, callback: l.callback === SANDBOX ? SANDBOX : l.callback, query: l.query || null, "@type": "Hub", api: API_BY_KEY[l.api]?.id, sandbox: l.callback === SANDBOX, createdAt: l.createdAt, createdBy: l.createdBy, delivered: l.delivered, failed: l.failed, paused: l.paused, lastStatus: l.lastStatus, lastAt: l.lastAt };
  }

  /** A listener's query: `eventType=A,B` keeps those events; any other attribute is matched on the event's resource. */
  #wants(l, event) {
    if (!l.query) return true;
    const params = new URLSearchParams(l.query);
    for (const [key, value] of params) {
      const wanted = value.toLowerCase().split(",").map((s) => s.trim()).filter(Boolean);
      const have = key === "eventType" ? [event.eventType] : valuesAt(Object.values(event.event)[0], key.replace(/^event\.\w+\./, "").split("."));
      if (!have.some((v) => wanted.includes(String(v).toLowerCase()))) return false;
    }
    return true;
  }

  #publish(apiKey, eventType, name, resource, title) {
    const listeners = this.#state.listeners.filter((l) => l.api === apiKey && !l.paused);
    if (!listeners.length) return;
    const event = { eventId: randomUUID(), eventTime: new Date().toISOString(), eventType, domain: "QNBN", title, priority: "Normal", event: { [name]: resource } };
    for (const l of listeners) if (this.#wants(l, event)) this.#deliver(l, event, 1).catch((error) => console.warn("[tmf] delivery:", error.message));
  }

  async #deliver(l, event, attempt, { test = false } = {}) {
    const body = JSON.stringify(event);
    const signature = sign(l.secret, body);
    const started = Date.now();
    let status = 0;
    let error = null;
    try {
      if (l.callback === SANDBOX) status = this.#sandboxReceive(l, event, body, signature);
      else {
        // The URL's form is checked again at each delivery; its addresses as the connection is made (publicLookup).
        const problem = await callbackProblem(l.callback, { resolve: false });
        if (problem) throw new Error(problem);
        status = await postJson(l.callback, body, { "Content-Type": "application/json", "User-Agent": "AlThuraya-TMF-Hub/1.0", "X-TMF-Event-Type": event.eventType, "X-TMF-Event-Id": event.eventId, "X-Signature-256": signature });
      }
    } catch (e) {
      error = e.name === "TimeoutError" || e.name === "AbortError" ? "No answer within 5 s" : clip(e.message, 160);
    }
    const ok = status >= 200 && status < 300;
    const d = { id: `DLV-${randomBytes(3).toString("hex").toUpperCase()}`, at: new Date().toISOString(), listener: l.id, api: API_BY_KEY[l.api]?.id, eventType: event.eventType, eventId: event.eventId, title: event.title, target: l.callback === SANDBOX ? "Sandbox listener" : hostOf(l.callback), status, ok, ms: Date.now() - started, attempt, test, error: ok ? null : (error ?? `HTTP ${status}`) };
    this.#state.deliveries = [d, ...this.#state.deliveries].slice(0, MAX_LOG);
    Object.assign(l, { lastStatus: status || null, lastAt: d.at });
    if (ok) Object.assign(l, { delivered: (l.delivered ?? 0) + 1, failures: 0 });
    else if (attempt === 1 && !test) setTimeout(() => this.#deliver(l, event, 2).catch(() => {}), RETRY_MS).unref?.();
    else {
      Object.assign(l, { failed: (l.failed ?? 0) + 1, failures: (l.failures ?? 0) + 1 });
      if (l.failures >= PAUSE_AFTER) l.paused = true;
    }
    this.#save();
    this.emit("delivery", d);
    return d;
  }

  /** The built-in listener checks the signature as a receiver must (HMAC-SHA256 of the raw body with its secret). */
  #sandboxReceive(l, event, body, signature) {
    const expected = Buffer.from(sign(l.secret, body));
    const given = Buffer.from(signature);
    const verified = expected.length === given.length && timingSafeEqual(expected, given);
    this.#state.receipts = [{ at: new Date().toISOString(), listener: l.id, eventType: event.eventType, eventId: event.eventId, title: event.title, bytes: Buffer.byteLength(body), verified, signature: `${signature.slice(0, 19)}…` }, ...this.#state.receipts].slice(0, 30);
    return verified ? 200 : 401;
  }

  /** Sends a test event to one listener (the console's "Send a test event"). */
  async test(identity, listenerId) {
    const check = access.check(identity, "integrations.manage");
    if (!check.ok) throw Object.assign(new Error(check.message), { status: 403 });
    const l = this.#state.listeners.find((x) => x.id === listenerId);
    if (!l) throw Object.assign(new Error("No such listener"), { status: 404 });
    const api = API_BY_KEY[l.api];
    const event = { eventId: randomUUID(), eventTime: new Date().toISOString(), eventType: api.events[0], domain: "QNBN", title: "Test event from the Integration Hub", priority: "Low", event: { [api.resource]: { id: "TEST", "@type": "Test" } } };
    return this.#deliver(l, event, 1, { test: true });
  }

  // ---------- the console ----------

  /** The console's "try it": a TMF call as a connected system makes it, acting as the person signed in. */
  async tryCall(identity, { method = "GET", path: p = "", body = null } = {}) {
    const verb = String(method).toUpperCase();
    if (!["GET", "POST", "PATCH", "DELETE"].includes(verb)) throw Object.assign(new Error("method is GET, POST, PATCH or DELETE"), { status: 400 });
    const raw = typeof p === "string" ? p.trim() : "";
    const rest = raw.replace(new RegExp(`^${ROOT}(?=/|$)`), "") || "/";
    if (!rest.startsWith("/") || rest.startsWith("//") || raw.length > 400) throw Object.assign(new Error(`path starts with / (after ${ROOT}), such as /troubleTicket/v4/troubleTicket?status=inProgress`), { status: 400 });
    let url;
    try {
      url = new URL(rest, "http://tmf.local");
    } catch {
      throw Object.assign(new Error("The path is not a valid URL path"), { status: 400 });
    }
    if (url.host !== "tmf.local") throw Object.assign(new Error("The path must stay on this server's /tmf-api"), { status: 400 });
    const query = Object.fromEntries(url.searchParams);
    const started = Date.now();
    const r = await this.handle({ method: verb, path: url.pathname, query, body: verb === "GET" || verb === "DELETE" ? null : body, identity, scope: "act", caller: { kind: "console", label: `${identity?.name ?? "Console"} (Integration Hub)` }, origin: this.#origin });
    return { request: { method: verb, url: `${ROOT}${url.pathname}${url.search}` }, status: r.status, headers: r.headers, body: r.body, ms: Date.now() - started };
  }

  /** The APIs, as GET /tmf-api lists them. */
  directory(origin = this.#origin) {
    return {
      name: "QNBN AI Workforce · TM Forum Open APIs",
      enabled: this.enabled,
      apis: TMF_APIS.map((a) => ({ id: a.id, name: a.name, href: `${origin}${ROOT}/${a.path}/${a.resource}`, operations: a.ops, hub: a.events.length ? `${origin}${ROOT}/${a.path}/hub` : null, events: a.events })),
      authentication: "Authorization: Bearer <connector key> (Integration Hub › Copilot & MCP); the key acts as its creator, within that person's roles",
    };
  }

  /** The Integration Hub's view: the APIs and their traffic, the listeners, the deliveries and what the sandbox received. */
  view() {
    const day = Date.now() - 86_400_000;
    const calls = this.#calls.filter((c) => Date.parse(c.at) >= day);
    const deliveries = this.#state.deliveries.filter((d) => Date.parse(d.at) >= day);
    // The business day (Doha), as the other doors count theirs.
    const dayOf = (iso) => new Intl.DateTimeFormat("en-CA", { timeZone: config.hotel.timeZone ?? "Asia/Qatar" }).format(new Date(iso));
    const now = dayOf(Date.now());
    const today = calls.filter((c) => dayOf(c.at) === now);
    return {
      enabled: this.enabled,
      edition: industry.active().id,
      base: `${this.#origin}${ROOT}`,
      ...(callbackDiffers() ? { internalBase: `${consoleBase()}${ROOT}` } : {}),
      apis: TMF_APIS.map((a) => ({ id: a.id, key: a.key, name: a.name, path: `${ROOT}/${a.path}/${a.resource}`, hub: a.events.length ? `${ROOT}/${a.path}/hub` : null, operations: a.ops, events: a.events, calls24h: calls.filter((c) => c.api === a.id).length })),
      listeners: this.#state.listeners.map((l) => this.#hubView(l)),
      deliveries: this.#state.deliveries.slice(0, 40),
      receipts: this.#state.receipts.slice(0, 20),
      calls: this.#calls.slice(0, 40),
      stats: { calls24h: calls.length, errors24h: calls.filter((c) => c.status >= 400).length, writes24h: calls.filter((c) => c.method !== "GET" && c.status < 300).length, callsToday: today.length, errorsToday: today.filter((c) => c.status >= 400).length, writesToday: today.filter((c) => c.method !== "GET" && c.status < 300).length, deliveredToday: deliveries.filter((d) => d.ok && dayOf(d.at) === now).length, delivered24h: deliveries.filter((d) => d.ok).length, failed24h: deliveries.filter((d) => !d.ok).length },
      // A real service for the console's examples (a fault report needs one).
      samples: this.enabled ? { service: qnbn.services({ client: "ACC-QIIB", status: "active", limit: 1 }).items[0]?.id ?? qnbn.services({ status: "active", limit: 1 }).items[0]?.id ?? null } : null,
    };
  }
}

export const tmf = new TmfGateway();
