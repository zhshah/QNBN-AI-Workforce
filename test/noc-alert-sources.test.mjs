// The NOC's monitoring integrations (server/noc/alert-sources.js, server/noc/alert-adapters, and the public endpoint
// server/routes-service/noc-inbound.js): every tool's adapter turns its own sample (and its variants) into alerts, the
// integrations keep only a hash of their token (shown once, rotated), and the endpoint takes a tool's call with its token
// in a header, as a Bearer token or in the URL: 202, 400, 401, 404, 413 and 429, every call counted. No network
// beyond this machine, nothing in the real data folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "noc-alert-sources-"));
for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
delete process.env.SQL_SERVER;
delete process.env.SQL_DATABASE;
Object.assign(process.env, {
  NOC_DATA_DIR: DIR,
  NOC_ALERTS_FILE: path.join(DIR, "noc-alerts.json"),
  NOC_ESCALATION_FILE: path.join(DIR, "noc-escalation.json"),
  NOC_SHIFTS_FILE: path.join(DIR, "noc-shifts.json"),
  NOC_SOURCES_FILE: path.join(DIR, "noc-sources.json"),
  SETTINGS_FILE: path.join(DIR, "settings.json"),
  AUDIT_LOG_FILE: path.join(DIR, "audit-log.jsonl"),
  PLATFORM_EVENTS_FILE: path.join(DIR, "platform-events.json"),
  QNBN_FILE: path.join(DIR, "qnbn.json"),
  ACCESS_FILE: path.join(DIR, "access.json"),
});
process.on("exit", () => fs.rmSync(DIR, { recursive: true, force: true }));

const express = (await import("express")).default;
const { auditLog } = await import("../server/audit-log.js");
const { alertCentre } = await import("../server/noc/alert-centre.js");
const { alertSources } = await import("../server/noc/alert-sources.js");
const { ADAPTERS, ADAPTER_LIST, normalizeWith } = await import("../server/noc/alert-adapters/index.js");
const { SEVERITIES } = await import("../server/noc/alert-adapters/common.js");
const inbound = await import("../server/routes-service/noc-inbound.js");

alertCentre.options.background = false;
const ADMIN = { kind: "person", id: "admin-1", name: "Test administrator" };
const sample = (kind) => structuredClone(ADAPTERS[kind].samplePayload);
const one = (kind, payload, settings = {}) => {
  const list = normalizeWith(kind, payload, settings);
  assert.equal(list.length, 1, `${kind}: one alert`);
  return list[0];
};

test("noc sources: every kind of tool turns its own sample into an alert", () => {
  assert.deepEqual(ADAPTER_LIST.map((a) => a.kind), ["azure-monitor", "prometheus", "grafana", "zabbix", "solarwinds", "nagios", "splunk", "servicenow", "datadog", "generic"]);
  for (const a of ADAPTER_LIST) {
    assert.ok(a.label && a.vendor, `${a.kind}: a label and a vendor`);
    assert.ok(a.howTo.split("\n").length >= 4, `${a.kind}: steps to set it up`);
    const list = normalizeWith(a.kind, a.samplePayload, { fieldPaths: a.sampleFieldPaths ?? {} });
    assert.ok(list.length >= 1, `${a.kind}: its sample makes an alert`);
    for (const n of list) {
      assert.ok(n.title && n.title !== "Alert", `${a.kind}: a title`);
      assert.ok(SEVERITIES.includes(n.severity), `${a.kind}: a severity`);
      assert.equal(n.status, "firing", `${a.kind}: the sample is a problem`);
      assert.ok(n.resource.name, `${a.kind}: a resource`);
      assert.ok(n.resource.site, `${a.kind}: the site the sample names`);
      assert.ok(n.service, `${a.kind}: the service the sample names`);
    }
  }
});

test("noc sources: Azure Monitor, Prometheus and Grafana: their severities and their resolved alerts", () => {
  const az = one("azure-monitor", sample("azure-monitor"));
  assert.equal(az.severity, "major");
  assert.equal(az.title, "OLT uplink packet loss on olt-lus-03-mgmt");
  assert.deepEqual(az.resource, { name: "olt-lus-03-mgmt", type: "host", site: "Lusail CO", segment: "LUS-WB-02" });
  assert.match(az.url, /^https:\/\/portal\.azure\.com\//);
  const azResolved = sample("azure-monitor");
  Object.assign(azResolved.data.essentials, { monitorCondition: "Resolved", severity: "Sev0", resolvedDateTime: "2026-11-27T17:02:00Z" });
  const back = one("azure-monitor", azResolved);
  assert.deepEqual([back.status, back.severity, back.resolvedAt], ["resolved", "critical", "2026-11-27T17:02:00.000Z"]);
  assert.throws(() => normalizeWith("azure-monitor", { data: {} }), (e) => e.status === 400 && /common alert schema/.test(e.message));
  const prom = one("prometheus", sample("prometheus"));
  assert.deepEqual([prom.severity, prom.fingerprint, prom.resource.name, prom.resource.type], ["critical", "6a3f2c9be1d04877", "olt-lus-03", "olt"]);
  const promResolved = sample("prometheus");
  promResolved.alerts[0].status = "resolved";
  promResolved.alerts.push({ ...structuredClone(promResolved.alerts[0]), status: "firing", fingerprint: "ff00", labels: { alertname: "HighTemp", severity: "warning", instance: "co-ls-bms:9100" } });
  const two = normalizeWith("prometheus", promResolved);
  assert.deepEqual(two.map((n) => n.status), ["resolved", "firing"]);
  assert.equal(two[1].severity, "warning");
  assert.throws(() => normalizeWith("prometheus", { status: "firing" }), (e) => e.status === 400);
  const graf = one("grafana", sample("grafana"));
  assert.deepEqual([graf.severity, graf.resource.type, graf.resource.segment], ["major", "segment", "LUS-WB-02"]);
  assert.match(graf.url, /viewPanel=4/);
  assert.ok(graf.tags.includes("folder:fibre plant"));
});

test("noc sources: Zabbix, SolarWinds and Nagios/Icinga: their words for severity and for over", () => {
  const z = one("zabbix", sample("zabbix"));
  assert.deepEqual([z.severity, z.status, z.resource.site, z.service], ["major", "firing", "Al Wakrah CO", "Central office power"]);
  assert.equal(one("zabbix", { ...sample("zabbix"), severity: "Disaster" }).severity, "critical");
  assert.equal(one("zabbix", { ...sample("zabbix"), severity: "Not classified" }).severity, "info");
  assert.equal(one("zabbix", { ...sample("zabbix"), status: "RESOLVED" }).status, "resolved");
  const zv = sample("zabbix");
  delete zv.status;
  zv.event_value = "0";
  assert.equal(one("zabbix", zv).status, "resolved");
  assert.equal(one("zabbix", { ...sample("zabbix"), host: "{HOST.NAME}" }).resource.name, sample("zabbix").trigger_name, "an unfilled macro is not a host");
  const sw = one("solarwinds", sample("solarwinds"));
  assert.deepEqual([sw.severity, sw.fingerprint, sw.resource.segment], ["critical", "117:8812", "WB-MS-01"]);
  assert.equal(one("solarwinds", { ...sample("solarwinds"), Severity: "Serious" }).severity, "major");
  assert.equal(one("solarwinds", { ...sample("solarwinds"), AlertStatus: "Reset" }).status, "resolved");
  const ng = one("nagios", sample("nagios"));
  assert.deepEqual([ng.severity, ng.title, ng.check], ["critical", "PON port 1/1/4 optical power CRITICAL on olt-lus-03", "PON port 1/1/4 optical power"]);
  assert.equal(one("nagios", { ...sample("nagios"), state: "WARNING" }).severity, "warning");
  assert.equal(one("nagios", { ...sample("nagios"), state: "OK", type: "RECOVERY" }).status, "resolved");
  assert.equal(one("nagios", { host: "core-sw-1", state: "DOWN", output: "PING CRITICAL" }).title, "Host core-sw-1 DOWN");
  assert.deepEqual(normalizeWith("nagios", { ...sample("nagios"), type: "ACKNOWLEDGEMENT" }), [], "an acknowledgement in Nagios says nothing new");
});

test("noc sources: Splunk, ServiceNow, Datadog and any tool by field paths", () => {
  const sp = one("splunk", sample("splunk"));
  assert.deepEqual([sp.severity, sp.title, sp.check], ["major", "ONT flapping on a PON port on olt-lus-03", "ONT flapping on a PON port"]);
  assert.match(sp.url, /results|@go/);
  assert.equal(one("splunk", { ...sample("splunk"), result: { host: "x", status: "resolved" } }).status, "resolved");
  assert.equal(one("splunk", { search_name: "Odd logins", result: {} }, { defaults: { severity: "minor" } }).severity, "minor", "the integration's default severity");
  const sn = one("servicenow", sample("servicenow"));
  assert.deepEqual([sn.severity, sn.fingerprint, sn.resource.site], ["major", "agg-wb-02/TenGigE0/0/0/3/ifOperStatus", "West Bay CO"]);
  const batch = normalizeWith("servicenow", { records: [{ ...sample("servicenow"), severity: "1" }, { ...sample("servicenow"), severity: "0" }, { ...sample("servicenow"), severity: "3", resolution_state: "Closing" }] });
  assert.deepEqual(batch.map((n) => [n.severity, n.status]), [["critical", "firing"], ["info", "resolved"], ["minor", "resolved"]]);
  const dd = one("datadog", sample("datadog"));
  assert.deepEqual([dd.title, dd.severity, dd.resource.name, dd.resource.site, dd.service], ["OLT CPU above 90%", "major", "olt-lus-03", "Lusail CO", "FTTH Lusail"]);
  assert.ok(dd.tags.includes("env:production") && !dd.tags.some((t) => t.startsWith("site:")));
  assert.equal(one("datadog", { ...sample("datadog"), priority: "P1" }).severity, "critical");
  assert.equal(one("datadog", { ...sample("datadog"), alert_type: "success", alert_transition: "Recovered", title: "[Recovered on {host:olt-lus-03}] OLT CPU above 90%" }).status, "resolved");
  const g = one("generic", sample("generic"), { fieldPaths: ADAPTERS.generic.sampleFieldPaths, severityMap: { P2: "critical" } });
  assert.deepEqual([g.title, g.severity, g.resource.name, g.fingerprint, g.status], ["Generator fuel below 25%", "critical", "gen-co-ry-01", "gen-co-ry-01/fuel", "firing"]);
  const guessed = normalizeWith("generic", [{ title: "Fan failure", severity: "high", host: "dc-ds-ahu-2", status: "open" }, { summary: "Door forced", level: "warning", hostname: "co-wb-door-4", state: "cleared" }]);
  assert.deepEqual(guessed.map((n) => [n.title, n.severity, n.resource.name, n.status]), [["Fan failure", "major", "dc-ds-ahu-2", "firing"], ["Door forced", "warning", "co-wb-door-4", "resolved"]]);
  assert.throws(() => normalizeWith("generic", { nothing: true }, { fieldPaths: { title: "alert.name" } }), (e) => e.status === 400 && /alert\.name/.test(e.message));
  assert.throws(() => normalizeWith("generic", { title: "x", __proto__: { polluted: true } }, { fieldPaths: { title: "__proto__.polluted" } }), (e) => e.status === 400, "a path never reaches a prototype");
  assert.throws(() => normalizeWith("nope", {}), (e) => e.status === 400);
});

test("noc sources: an integration's token is shown once, kept as a hash and rotated; its settings are checked", async () => {
  await alertSources.load();
  await alertSources.reset();
  await assert.rejects(alertSources.create({ name: "x", kind: "carrier-pigeon", defaults: { severity: "huge" }, severityMap: { P1: "urgent" }, fieldPaths: { title: "a.b" } }, ADMIN), (e) => e.status === 400 && /Name/.test(e.message) && /Kind/.test(e.message) && /Default severity/.test(e.message) && /Severity map/.test(e.message));
  await assert.rejects(alertSources.create({ name: "Prom", kind: "prometheus", fieldPaths: { title: "a.b" } }, ADMIN), /for the “Any tool \(JSON\)” kind only/);
  const { source, token } = await alertSources.create({ name: "Prometheus (production)", kind: "prometheus", defaults: { severity: "minor", tags: ["Core"], service: "Metro" }, severityMap: { page: "critical" } }, ADMIN);
  assert.match(source.id, /^SRC-[0-9A-F]{6}$/);
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(source.tokenHint, `…${token.slice(-4)}`);
  assert.equal(source.endpoint.endsWith(`/api/public/alerts/${source.id}`), true);
  assert.deepEqual(source.stats, { received: 0, accepted: 0, rejected: 0, alerts: 0, lastAt: null, lastAcceptedAt: null, lastError: null, lastErrorAt: null });
  const kept = fs.readFileSync(process.env.NOC_SOURCES_FILE, "utf8");
  assert.ok(!kept.includes(token), "the token is never kept");
  assert.ok(kept.includes(alertSources.find(source.id).tokenHash));
  assert.equal(alertSources.verify(alertSources.find(source.id), token), true);
  assert.equal(alertSources.verify(alertSources.find(source.id), `${token}x`), false);
  const view = await alertSources.view();
  assert.ok(!JSON.stringify(view).includes(alertSources.find(source.id).tokenHash), "the hash never leaves the server");
  assert.equal(view.kinds.length, 10);
  const rotated = await alertSources.rotate(source.id, ADMIN);
  assert.notEqual(rotated.token, token);
  assert.equal(alertSources.verify(alertSources.find(source.id), token), false, "the old token stops working");
  assert.equal(alertSources.verify(alertSources.find(source.id), rotated.token), true);
  // A partial change keeps the rest.
  const off = await alertSources.update(source.id, { enabled: false }, ADMIN);
  assert.equal(off.source.enabled, false);
  assert.deepEqual(off.source.severityMap, { page: "critical" });
  assert.deepEqual(off.source.defaults, { severity: "minor", tags: ["core"], service: "Metro" });
  await assert.rejects(alertSources.update(source.id, { kind: "zabbix" }, ADMIN), (e) => e.status === 400);
  // Test: what the sample makes, raised only when asked.
  const before = alertCentre.list({}).total;
  const preview = await alertSources.test(source.id, {}, ADMIN);
  assert.equal(preview.alerts.length, 1);
  assert.equal(preview.alerts[0].fingerprint, `${source.id}:6a3f2c9be1d04877`);
  assert.deepEqual(preview.stored, []);
  assert.equal(alertCentre.list({}).total, before);
  const stored = await alertSources.test(source.id, { store: true }, ADMIN);
  assert.equal(stored.stored.length, 1);
  assert.ok(alertCentre.get(stored.stored[0]).tags.includes("test"));
  await assert.rejects(alertSources.test(source.id, { payload: { not: "alertmanager" } }, ADMIN), (e) => e.status === 400);
  assert.deepEqual(await alertSources.remove(source.id, ADMIN), { ok: true });
  await assert.rejects(alertSources.remove(source.id, ADMIN), (e) => e.status === 404);
});

test("noc sources: the public endpoint takes a tool's call with its token: 202, 401, 404, 413, 400 and 429", async () => {
  await Promise.all([alertSources.load(), alertCentre.load()]);
  await alertSources.reset();
  await alertCentre.reset();
  const { source, token } = await alertSources.create({ name: "Grafana (NOC)", kind: "grafana" }, ADMIN);
  const off = await alertSources.create({ name: "Old Zabbix", kind: "zabbix", enabled: false }, ADMIN);
  const audits = [];
  const record = auditLog.record;
  auditLog.record = (entry) => (audits.push(entry), record.call(auditLog, entry));
  // The service routes are mounted before any body parser and Access management, as in server/index.js.
  const app = express();
  inbound.default(app, { visitorIp: (req) => req.socket.remoteAddress });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const url = (id = source.id, query = "") => `http://127.0.0.1:${server.address().port}/api/public/alerts/${id}${query}`;
  const post = (target, body, headers = {}) => fetch(target, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
  try {
    const payload = sample("grafana");
    let res = await post(url(), payload);
    assert.equal(res.status, 401);
    assert.match(res.headers.get("www-authenticate"), /Bearer/);
    assert.equal((await post(url(), payload, { "x-alert-token": "wrong" })).status, 401);
    res = await post(url(), payload, { "x-alert-token": token });
    assert.equal(res.status, 202);
    const first = await res.json();
    assert.equal(first.accepted, 1);
    assert.equal(first.alerts.length, 1);
    assert.equal(first.created, 1);
    const alert = alertCentre.get(first.alerts[0]);
    assert.deepEqual(alert.source, { id: source.id, kind: "grafana", name: "Grafana (NOC)" });
    assert.equal(alert.fingerprint, `${source.id}:c1d9e4f2a7b03e55`);
    res = await post(url(), payload, { authorization: `Bearer ${token}` });
    assert.deepEqual((await res.json()).alerts, first.alerts, "a repeat is the same alert");
    res = await post(url(source.id, `?token=${encodeURIComponent(token)}`), payload);
    assert.equal(res.status, 202);
    assert.equal(alertCentre.get(first.alerts[0]).count, 3);
    // Resolved by the tool.
    const resolved = sample("grafana");
    resolved.status = "resolved";
    resolved.alerts[0].status = "resolved";
    res = await post(url(), resolved, { "x-alert-token": token });
    assert.deepEqual((await res.json()).resolved, first.alerts);
    assert.equal(alertCentre.get(first.alerts[0]).status, "resolved");
    assert.equal(alertCentre.get(first.alerts[0]).resolvedBy.kind, "source");
    // Unknown and switched-off integrations, too large, not JSON, not the tool's format.
    assert.equal((await post(url("SRC-000000"), payload, { "x-alert-token": token })).status, 404);
    assert.equal((await post(url("not-an-id"), payload, { "x-alert-token": token })).status, 404);
    assert.equal((await post(url(off.source.id), {}, { "x-alert-token": off.token })).status, 404);
    assert.equal((await post(url(), { alerts: [{ labels: { alertname: "x".repeat(300_000) } }] }, { "x-alert-token": token })).status, 413);
    assert.equal((await post(url(), "{not json", { "x-alert-token": token })).status, 400);
    res = await post(url(), { hello: "world" }, { "x-alert-token": token });
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /Grafana/);
    const stats = alertSources.sourceView(alertSources.find(source.id)).stats;
    assert.deepEqual({ received: stats.received, accepted: stats.accepted, rejected: stats.rejected }, { received: 9, accepted: 4, rejected: 5 });
    assert.match(stats.lastError, /Grafana/);
    assert.ok(stats.lastAcceptedAt);
    assert.ok(audits.some((e) => e.category === "security" && e.outcome === "denied" && /doesn't exist/.test(e.action)));
    assert.ok(audits.some((e) => e.category === "security" && /switched-off/.test(e.action)));
    assert.ok(audits.some((e) => e.category === "security" && /too large/.test(e.action)));
    assert.ok(audits.some((e) => e.category === "security" && /not in the tool's format/.test(e.action)));
    // 600 calls a minute for an integration, then 429 (counted before the token is even read).
    let limited = null;
    for (let i = 0; i < inbound.PER_MINUTE + 5 && !limited; i += 25) {
      const batch = await Promise.all(Array.from({ length: 25 }, () => post(url(), "{}", { "x-alert-token": "wrong" })));
      limited = batch.find((r) => r.status === 429) ?? null;
    }
    assert.ok(limited, "the integration is rate-limited");
    assert.ok(Number(limited.headers.get("retry-after")) >= 1);
    assert.equal((await post(url(), payload, { "x-alert-token": token })).status, 429, "even with the right token");
  } finally {
    auditLog.record = record;
    await new Promise((resolve) => server.close(resolve));
  }
});

test("noc sources: the token is read from the header, a Bearer token or the URL", () => {
  const req = (headers = {}, query = {}) => ({ get: (h) => headers[h.toLowerCase()] ?? undefined, query });
  assert.equal(inbound.tokenOf(req({ "x-alert-token": " abc " })), "abc");
  assert.equal(inbound.tokenOf(req({ authorization: "Bearer def" })), "def");
  assert.equal(inbound.tokenOf(req({ authorization: "Basic xyz" }, { token: "ghi" })), "ghi");
  assert.equal(inbound.tokenOf(req()), null);
});
