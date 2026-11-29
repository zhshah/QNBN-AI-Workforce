// The NOC's monitoring integrations (sources): each is one monitoring tool (Azure Monitor, Prometheus Alertmanager,
// Grafana, Zabbix, SolarWinds, Nagios/Icinga, Splunk, ServiceNow, Datadog, or any tool posting JSON) that sends its
// alerts to the public endpoint /api/public/alerts/<id> (server/routes-service/noc-inbound.js) with its token. The token
// is 32 random bytes, shown once and kept only as its SHA-256 hash; a Global Administrator rotates it. Each call is
// counted (received, accepted, rejected, the last error); the adapter of the source's kind turns its payload into alerts
// (server/noc/alert-adapters), a "resolved" one resolves the matching open alert. Kept in NOC_SOURCES_FILE (default
// data/noc-sources.json).
import { EventEmitter } from "node:events";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { config } from "../config.js";
import { callbackBase, callbackDiffers, consoleBase } from "../addresses.js";
import { auditLog } from "../audit-log.js";
import { readJson, writeQueue } from "../store.js";
import { nocFile } from "./files.js";
import { SEVERITIES } from "./alert-settings.js";
import { alertCentre } from "./alert-centre.js";
import { ADAPTER_LIST, ADAPTERS, normalizeWith } from "./alert-adapters/index.js";
import { FIELD_PATHS } from "./alert-adapters/generic.js";

const FILE = () => process.env.NOC_SOURCES_FILE || nocFile("sources");
export const SOURCE_ID = /^SRC-[0-9A-F]{6}$/;
const MAX_SOURCES = 50;
const PATH = /^[$A-Za-z0-9_.[\]'"-]{1,200}$/;

const clip = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const fail = (status, message, errors = null) => Object.assign(new Error(message), { status, ...(errors ? { errors } : {}) });
const hashOf = (token) => createHash("sha256").update(String(token), "utf8").digest("hex");
// Monitoring tools outside the network send their alerts to the callback address; those inside may use the console's.
const baseUrl = () => callbackBase();
const blankStats = () => ({ received: 0, accepted: 0, rejected: 0, alerts: 0, lastAt: null, lastAcceptedAt: null, lastError: null, lastErrorAt: null });

/** The kinds of tool, as the console lists them: { kind, label, vendor, auth, howTo, samplePayload }. */
export const kinds = () => ADAPTER_LIST.map((a) => ({ kind: a.kind, label: a.label, vendor: a.vendor, auth: "token", howTo: a.howTo, samplePayload: a.samplePayload, severityMap: { ...(a.severityMap ?? {}) }, ...(a.sampleFieldPaths ? { sampleFieldPaths: a.sampleFieldPaths } : {}) }));

function checkSource(input, { kind: fixedKind = null } = {}) {
  const b = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const errors = [];
  const name = clip(b.name, 80);
  if (name.length < 2) errors.push("Name: 2 to 80 characters");
  const kind = fixedKind ?? String(b.kind ?? "");
  if (!ADAPTERS[kind]) errors.push(`Kind: ${ADAPTER_LIST.map((a) => a.kind).join(", ")}`);
  if (fixedKind && b.kind !== undefined && b.kind !== fixedKind) errors.push("Kind: an integration's kind does not change (add another integration)");
  const d = b.defaults && typeof b.defaults === "object" ? b.defaults : {};
  if (d.severity && !SEVERITIES.includes(d.severity)) errors.push(`Default severity: ${SEVERITIES.join(", ")}`);
  if (d.tags !== undefined && !Array.isArray(d.tags)) errors.push("Default tags: a list of words");
  const defaults = { severity: SEVERITIES.includes(d.severity) ? d.severity : null, tags: [...new Set((Array.isArray(d.tags) ? d.tags : []).map((t) => clip(t, 40).toLowerCase()).filter(Boolean))].slice(0, 10), service: clip(d.service, 80) || null };
  const severityMap = {};
  const m = b.severityMap && typeof b.severityMap === "object" && !Array.isArray(b.severityMap) ? b.severityMap : {};
  for (const [k, v] of Object.entries(m).slice(0, 40)) {
    const key = clip(k, 60);
    if (!key) continue;
    if (!SEVERITIES.includes(v)) errors.push(`Severity map: “${key}” becomes one of ${SEVERITIES.join(", ")}`);
    else severityMap[key] = v;
  }
  const fieldPaths = {};
  const p = b.fieldPaths && typeof b.fieldPaths === "object" && !Array.isArray(b.fieldPaths) ? b.fieldPaths : {};
  for (const [k, v] of Object.entries(p)) {
    if (!FIELD_PATHS.includes(k)) {
      errors.push(`Field paths: ${FIELD_PATHS.join(", ")}`);
      continue;
    }
    const path = clip(v, 200);
    if (!path) continue;
    if (!PATH.test(path)) errors.push(`Field path for ${k}: a JSON path such as alert.name or $.data.severity`);
    else fieldPaths[k] = path;
  }
  if (Object.keys(fieldPaths).length && kind !== "generic") errors.push("Field paths are for the “Any tool (JSON)” kind only");
  if (errors.length) throw fail(400, errors.join(" · "), errors);
  return { name, kind, defaults, severityMap, fieldPaths: kind === "generic" ? fieldPaths : {}, enabled: b.enabled !== false };
}

class AlertSources extends EventEmitter {
  #data = { version: 1, sources: [] };
  #write = null;
  #loaded = null;
  #statsTimer = null;

  /** Reads the integrations (once). */
  load() {
    this.#loaded ??= (async () => {
      const data = await readJson(FILE()).catch(() => null);
      if (data?.version === 1 && Array.isArray(data.sources)) this.#data = { version: 1, sources: data.sources.filter((s) => SOURCE_ID.test(s?.id ?? "")) };
    })();
    return this.#loaded;
  }

  #save() {
    this.#write ??= writeQueue(FILE(), "noc-sources");
    return this.#write(JSON.stringify(this.#data, null, 1));
  }

  /** The tests: no integrations. */
  async reset() {
    this.#data = { version: 1, sources: [] };
    await this.#save();
    this.emit("change");
  }

  /** An integration as kept (with its token's hash), or null. */
  find(id) {
    return this.#data.sources.find((s) => s.id === String(id ?? "").toUpperCase()) ?? null;
  }

  /** An integration as the console shows it: never the token, only its last four characters. */
  sourceView(s) {
    const adapter = ADAPTERS[s.kind];
    return {
      id: s.id,
      name: s.name,
      kind: s.kind,
      kindLabel: adapter?.label ?? s.kind,
      enabled: s.enabled !== false,
      endpoint: `${baseUrl()}/api/public/alerts/${s.id}`,
      ...(callbackDiffers() ? { internalEndpoint: `${consoleBase()}/api/public/alerts/${s.id}` } : {}),
      tokenHint: s.tokenHint,
      defaults: { ...s.defaults },
      severityMap: { ...s.severityMap },
      fieldPaths: { ...s.fieldPaths },
      stats: { ...blankStats(), ...s.stats },
      createdAt: s.createdAt,
      createdBy: s.createdBy ?? null,
      updatedAt: s.updatedAt ?? null,
      updatedBy: s.updatedBy ?? null,
      rotatedAt: s.rotatedAt ?? null,
    };
  }

  /** The console's page: the kinds of tool (with how to point each at the NOC) and the integrations. */
  async view() {
    await this.load();
    return { kinds: kinds(), sources: this.#data.sources.map((s) => this.sourceView(s)) };
  }

  #newToken(s, now) {
    const token = randomBytes(32).toString("base64url");
    Object.assign(s, { tokenHash: hashOf(token), tokenHint: `…${token.slice(-4)}`, rotatedAt: now });
    return token;
  }

  #audit(identity, action, s, detail, severity = "info") {
    auditLog.record({ category: "admin", action, actor: identity ?? undefined, severity, target: `NOC › Monitoring integrations › ${s.name} (${s.id})`, detail, source: "noc-alerts", data: { sourceId: s.id, kind: s.kind } });
  }

  async create(input, identity = null, { now = new Date().toISOString() } = {}) {
    await this.load();
    if (this.#data.sources.length >= MAX_SOURCES) throw fail(409, `At most ${MAX_SOURCES} monitoring integrations`);
    const clean = checkSource(input);
    let id;
    do id = `SRC-${randomBytes(3).toString("hex").toUpperCase()}`;
    while (this.find(id));
    const s = { id, ...clean, stats: blankStats(), createdAt: now, createdBy: identity?.name ?? null, updatedAt: null, updatedBy: null };
    const token = this.#newToken(s, now);
    this.#data.sources.push(s);
    await this.#save();
    this.#audit(identity, `Added the monitoring integration “${s.name}”`, s, `${ADAPTERS[s.kind].label} · token …${token.slice(-4)} issued (shown once)`, "medium");
    this.emit("change");
    return { source: this.sourceView(s), token };
  }

  async update(id, input, identity = null, { now = new Date().toISOString() } = {}) {
    await this.load();
    const s = this.find(id);
    if (!s) throw fail(404, "There is no such monitoring integration");
    // What the request leaves out stays as it is (a switch alone keeps the maps and defaults).
    const merged = { name: s.name, enabled: s.enabled !== false, defaults: s.defaults, severityMap: s.severityMap, fieldPaths: s.fieldPaths, ...(input && typeof input === "object" && !Array.isArray(input) ? input : {}) };
    const clean = checkSource(merged, { kind: s.kind });
    const changes = [];
    if (clean.name !== s.name) changes.push(`name “${s.name}” → “${clean.name}”`);
    if (clean.enabled !== (s.enabled !== false)) changes.push(clean.enabled ? "switched on" : "switched off");
    if (JSON.stringify(clean.defaults) !== JSON.stringify(s.defaults)) changes.push("defaults");
    if (JSON.stringify(clean.severityMap) !== JSON.stringify(s.severityMap)) changes.push("severity map");
    if (JSON.stringify(clean.fieldPaths) !== JSON.stringify(s.fieldPaths)) changes.push("field paths");
    Object.assign(s, { name: clean.name, enabled: clean.enabled, defaults: clean.defaults, severityMap: clean.severityMap, fieldPaths: clean.fieldPaths, updatedAt: now, updatedBy: identity?.name ?? null });
    await this.#save();
    if (changes.length) this.#audit(identity, `Changed the monitoring integration “${s.name}”`, s, changes.join(" · "));
    this.emit("change");
    return { source: this.sourceView(s) };
  }

  async remove(id, identity = null) {
    await this.load();
    const s = this.find(id);
    if (!s) throw fail(404, "There is no such monitoring integration");
    this.#data.sources = this.#data.sources.filter((x) => x !== s);
    await this.#save();
    this.#audit(identity, `Deleted the monitoring integration “${s.name}”`, s, `Its token no longer works; its alerts stay in the Alert centre`, "medium");
    this.emit("change");
    return { ok: true };
  }

  /** A new token (shown once); the old one stops working at once. */
  async rotate(id, identity = null, { now = new Date().toISOString() } = {}) {
    await this.load();
    const s = this.find(id);
    if (!s) throw fail(404, "There is no such monitoring integration");
    const token = this.#newToken(s, now);
    await this.#save();
    this.#audit(identity, `Rotated the token of the monitoring integration “${s.name}”`, s, `New token …${token.slice(-4)} (shown once); the old one stopped working`, "medium");
    this.emit("change");
    return { source: this.sourceView(s), token };
  }

  /** Whether a token is the integration's (compared by hash, in constant time). */
  verify(s, token) {
    if (!s?.tokenHash || typeof token !== "string" || !token || token.length > 400) return false;
    const a = Buffer.from(hashOf(token), "hex");
    const b = Buffer.from(s.tokenHash, "hex");
    return a.length === b.length && timingSafeEqual(a, b);
  }

  /** One call counted: "accepted" or "rejected" (with why); saved within a few seconds, the consoles told. */
  count(s, outcome, { error = null, alerts = 0, now = new Date().toISOString() } = {}) {
    s.stats = { ...blankStats(), ...s.stats };
    s.stats.received += 1;
    s.stats.lastAt = now;
    if (outcome === "accepted") {
      s.stats.accepted += 1;
      s.stats.alerts += alerts;
      s.stats.lastAcceptedAt = now;
    } else {
      s.stats.rejected += 1;
      s.stats.lastError = clip(error, 200) || "Refused";
      s.stats.lastErrorAt = now;
    }
    if (this.#statsTimer) return;
    this.#statsTimer = setTimeout(() => {
      this.#statsTimer = null;
      this.#save();
      this.emit("change");
    }, 2000);
    this.#statsTimer.unref?.();
  }

  /** A payload in the source's format as normalized alerts (the adapter's work, with the source's settings). */
  normalize(s, payload) {
    return normalizeWith(s.kind, payload, { severityMap: s.severityMap, defaults: s.defaults, fieldPaths: s.fieldPaths });
  }

  /**
   * Takes a call's payload: each alert raised (or repeated), each "resolved" one resolving its open alert. Returns
   * { accepted, alerts: [ids], resolved: [ids], created, repeated }. `test` marks what it raises.
   */
  async ingest(s, payload, { test = false } = {}) {
    await alertCentre.load();
    const list = this.normalize(s, payload);
    const ids = [];
    const resolved = [];
    let created = 0;
    let repeated = 0;
    for (const n of list) {
      const fingerprint = `${s.id}:${n.fingerprint ? n.fingerprint : `${(n.resource.name ?? "-").toLowerCase()}:${(n.check ?? n.title).toLowerCase()}`}`;
      const source = { id: s.id, kind: s.kind, name: s.name };
      if (n.status === "resolved") {
        const done = alertCentre.resolveByFingerprint(fingerprint, { by: { kind: "source", name: s.name, id: s.id }, code: "auto-cleared", note: `${s.name} reported it resolved${n.resolvedAt ? ` at ${n.resolvedAt.slice(11, 16)} UTC` : ""}` });
        if (done) {
          ids.push(done.id);
          resolved.push(done.id);
        }
        continue;
      }
      const out = alertCentre.raise({ title: n.title, severity: n.severity, description: n.description, source, resource: n.resource, service: n.service, tags: test ? [...n.tags, "test"] : n.tags, fingerprint, check: n.check, details: n.details, url: n.url, firedAt: n.firedAt });
      if (out.created) created += 1;
      else repeated += 1;
      ids.push(out.alert.id);
    }
    return { accepted: list.length, alerts: [...new Set(ids)], resolved, created, repeated };
  }

  /** The console's Test: what a payload (the kind's sample by default) becomes; `store` raises the alerts too. */
  async test(id, { payload = null, store = false } = {}, identity = null) {
    await this.load();
    const s = this.find(id);
    if (!s) throw fail(404, "There is no such monitoring integration");
    const adapter = ADAPTERS[s.kind];
    const body = payload && typeof payload === "object" ? payload : structuredClone(adapter.samplePayload);
    const testSource = s.kind === "generic" && !payload && !Object.keys(s.fieldPaths ?? {}).length ? { ...s, fieldPaths: adapter.sampleFieldPaths ?? {} } : s;
    let alerts;
    try {
      alerts = this.normalize(testSource, body).map((n) => ({ ...n, fingerprint: `${s.id}:${n.fingerprint ? n.fingerprint : `${(n.resource.name ?? "-").toLowerCase()}:${(n.check ?? n.title).toLowerCase()}`}`, source: { id: s.id, kind: s.kind, name: s.name } }));
    } catch (error) {
      if (!error.status) throw error;
      throw fail(400, `The payload does not make alerts: ${error.message}`);
    }
    let stored = [];
    if (store === true) {
      stored = (await this.ingest(testSource, body, { test: true })).alerts;
      auditLog.record({ category: "noc", action: `Sent a test payload of “${s.name}” to the Alert centre`, actor: identity ?? undefined, target: `NOC › Monitoring integrations › ${s.name} (${s.id})`, detail: `${alerts.length} alert${alerts.length === 1 ? "" : "s"} from the payload; ${stored.length} raised or updated`, source: "noc-alerts", data: { sourceId: s.id, stored } });
    }
    return { alerts, stored };
  }
}

export const alertSources = new AlertSources();
