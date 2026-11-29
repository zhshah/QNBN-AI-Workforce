// The NOC's Alert centre (Telecommunications edition): every alert from the monitoring tools (server/noc/alert-sources.js),
// the network twin, the runbook alarms and the platform's health (server/noc/alert-bridges.js) and the people in the NOC,
// in one place. An alert is deduplicated by its fingerprint (an open alert that fires again counts, it never doubles),
// carries its SLA (acknowledge and resolve by, from its escalation policy), the shift it was raised in, who has it, its
// escalation (server/noc/alert-escalation.js), the AI agent's triage (server/noc/alert-centre-playbooks.js) and a
// timeline of everything that happened to it. People acknowledge, assign, escalate, resolve (with a code), reopen,
// comment on and suppress alerts; the source resolves what it clears. Raised, acknowledged, escalated, resolved,
// assigned, reopened and suppressed are platform events (so the audit log, outbound webhooks and designed processes see
// them). Kept in NOC_ALERTS_FILE (default data/noc-alerts.json): the open alerts and the resolved ones of the retention
// period (90 days by default), 5,000 at most.
import { EventEmitter } from "node:events";
import { randomBytes } from "node:crypto";
import { readJson, writeQueue } from "../store.js";
import { platformEvents } from "../platform-events.js";
import { AGENTS } from "../personas.js";
import { NETWORK } from "../network-twin.js";
import { nocFile } from "./files.js";
import { alertSetting, SEVERITIES, SEVERITY_LABEL, SEVERITY_RANK } from "./alert-settings.js";
import { alertEscalation, CHANNEL_LABEL, MAX_REPEATS } from "./alert-escalation.js";
import { shifts, zoneDay, zoneTime } from "./shifts.js";

const FILE = () => process.env.NOC_ALERTS_FILE || nocFile("alerts");
const MIN = 60_000;
const H = 60 * MIN;
const DAY = 24 * H;
const MAX_ALERTS = 5000;
const MAX_TIMELINE = 150;
const LIST_TIMELINE = 3;
const ACTIVE = new Set(["open", "acknowledged", "escalated", "suppressed"]);
export const STATUSES = ["open", "acknowledged", "escalated", "resolved", "closed", "suppressed"];
export const RESOLUTION_CODES = ["fixed", "false-positive", "duplicate", "external", "auto-cleared", "other"];
export const CODE_LABEL = { fixed: "Fixed", "false-positive": "False positive", duplicate: "Duplicate", external: "External cause", "auto-cleared": "Cleared by itself", other: "Other" };
export const RESOURCE_TYPES = ["olt", "segment", "site", "service", "host", "app", "closure"];
const STATUS_RANK = { escalated: 0, open: 1, acknowledged: 2, suppressed: 3, resolved: 4, closed: 5 };
const LINK_KEYS = ["incidentId", "missionId", "caseId", "changeId", "ticketId", "twinIncidentId", "sourceUrl"];
const SECRET = /secret|password|passwd|token|apikey|api_key|authorization|signature|cookie|credential/i;

const clip = (value, max) => String(value ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ").replace(/[ \t]+/g, " ").trim().slice(0, max);
const lower = (v) => String(v ?? "").trim().toLowerCase();
const fail = (status, message) => Object.assign(new Error(message), { status });
const iso = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);
const ms = (v) => (v ? Date.parse(v) : NaN);
const csv = (v) => (Array.isArray(v) ? v : String(v ?? "").split(",")).map((x) => lower(x)).filter(Boolean);
const round1 = (n) => (Number.isFinite(n) ? Math.round(n * 10) / 10 : null);
const avg = (list) => (list.length ? round1(list.reduce((s, x) => s + x, 0) / list.length) : null);
const minutesBetween = (a, b) => (Number.isFinite(ms(a)) && Number.isFinite(ms(b)) ? Math.max(0, (ms(b) - ms(a)) / MIN) : null);
const agentName = (key = "operations") => AGENTS[key]?.name ?? "The NOC agent";
const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
export const isActive = (a) => ACTIVE.has(a?.status);

// ---------- what the network twin knows about a resource's name ----------
const SEGMENT_BY_ID = new Map(NETWORK.segments.map((s) => [s.id.toUpperCase(), s]));
const SITE_BY_ID = new Map(NETWORK.sites.map((s) => [s.id.toUpperCase(), s]));
const SITE_BY_NAME = new Map(NETWORK.sites.map((s) => [s.name.toLowerCase(), s]));
const CLOSURE_BY_ID = new Map(NETWORK.closures.map((c) => [c.id.toUpperCase(), c]));

/** A resource with the twin's names: a cable's ID, a site's name, a splice closure's cable. */
export function enrichResource(input) {
  const r = input && typeof input === "object" ? input : {};
  const out = { name: clip(r.name, 120) || null, type: RESOURCE_TYPES.includes(r.type) ? r.type : null, site: clip(r.site, 80) || null, segment: clip(r.segment, 40) || null };
  const key = (out.name ?? "").toUpperCase();
  if (SEGMENT_BY_ID.has(key)) Object.assign(out, { name: SEGMENT_BY_ID.get(key).id, type: "segment", segment: SEGMENT_BY_ID.get(key).id });
  else if (SITE_BY_ID.has(key) || SITE_BY_NAME.has(key.toLowerCase())) {
    const s = SITE_BY_ID.get(key) ?? SITE_BY_NAME.get(key.toLowerCase());
    Object.assign(out, { type: "site", site: s.name });
  } else if (CLOSURE_BY_ID.has(key)) Object.assign(out, { name: CLOSURE_BY_ID.get(key).id, type: "closure", segment: out.segment ?? CLOSURE_BY_ID.get(key).segment });
  if (out.site) {
    const s = SITE_BY_ID.get(out.site.toUpperCase()) ?? SITE_BY_NAME.get(out.site.toLowerCase());
    if (s) out.site = s.name;
  }
  if (out.segment && SEGMENT_BY_ID.has(out.segment.toUpperCase())) out.segment = SEGMENT_BY_ID.get(out.segment.toUpperCase()).id;
  if (out.name && !out.type && /^olt[-_ ]/i.test(out.name)) out.type = "olt";
  if (!out.name) out.type = null;
  return out;
}

// ---------- the platform events ----------
const f = (key, label, type = "text") => ({ key, label, type });
const FIELDS = [
  f("alertId", "Alert ID"),
  f("title", "Alert"),
  f("severity", "Severity: critical, major, minor, warning or info"),
  f("status", "Status: open, acknowledged, escalated, resolved, closed or suppressed"),
  f("source", "Raised by (the tool or system)"),
  f("sourceId", "Source ID (SRC-…, network-twin, network-alarms, manual or platform)"),
  f("sourceKind", "Kind of source (azure-monitor, prometheus, network-twin…)"),
  f("resource", "Resource"),
  f("site", "Site"),
  f("segment", "Cable (segment ID)"),
  f("service", "Service"),
  f("tags", "Tags", "list"),
  f("count", "Times it fired", "number"),
];
const SAMPLE = { alertId: "AL-7F3A92", title: "Link down on OLT-LUS-03 port 1/1/4", severity: "critical", status: "open", source: "Prometheus (production)", sourceId: "SRC-1A2B3C", sourceKind: "prometheus", resource: "OLT-LUS-03", site: "Lusail CO", segment: "LUS-WB-02", service: "FTTH Lusail", tags: ["fibre", "lusail"], count: 1 };
const BY = [f("by", "By"), f("byKind", "By: person, agent, system or source")];
for (const def of [
  { type: "alert.raised", title: "An alert was raised", description: "A monitoring tool, the network twin, a runbook alarm, the platform's health or a person raised a new alert in the NOC's Alert centre (an open alert that fires again only counts).", fields: [...FIELDS, f("fingerprint", "Fingerprint (the dedup key)"), f("incidentId", "Incident ID"), f("missionId", "Mission ID"), f("policy", "Escalation policy")], sample: { ...SAMPLE, fingerprint: "SRC-1A2B3C:olt-lus-03:OLTPortDown", incidentId: null, missionId: null, policy: "Critical and major alerts" } },
  { type: "alert.acknowledged", title: "An alert was acknowledged", description: "A person (or an AI agent, when its escalation policy says so) took an alert: its escalation stops.", fields: [...FIELDS, ...BY, f("minutes", "Minutes to acknowledge", "number")], sample: { ...SAMPLE, status: "acknowledged", by: "Hamad Saleh", byKind: "person", minutes: 4.5 } },
  { type: "alert.escalated", title: "An alert was escalated", description: "Nobody acknowledged an alert in time (or a person escalated it): the next level of its escalation policy was told.", fields: [...FIELDS, f("level", "Level", "number"), f("levelName", "Level's name"), f("delivered", "Deliveries made", "number"), f("failed", "Deliveries that failed", "number"), f("manual", "Escalated by a person", "boolean"), ...BY], sample: { ...SAMPLE, status: "escalated", level: 2, levelName: "Duty NOC manager", delivered: 3, failed: 1, manual: false, by: null, byKind: "system" } },
  { type: "alert.resolved", title: "An alert was resolved", description: "An alert was resolved with its code (fixed, false positive, duplicate, external, cleared by itself, other): by a person, an AI agent or the tool that raised it.", fields: [...FIELDS, ...BY, f("code", "Resolution code"), f("minutes", "Minutes to resolve", "number")], sample: { ...SAMPLE, status: "resolved", by: "Prometheus (production)", byKind: "source", code: "auto-cleared", minutes: 42 } },
  { type: "alert.assigned", title: "An alert was assigned", description: "An alert was given to a person or an AI agent.", fields: [...FIELDS, f("assignee", "Assigned to"), f("assigneeKind", "Assigned to: person or agent"), ...BY], sample: { ...SAMPLE, assignee: "Khalid Al-Marri", assigneeKind: "person", by: "Yousef", byKind: "agent" } },
  { type: "alert.reopened", title: "An alert was reopened", description: "A resolved alert was reopened by a person, or because it fired again soon after it was resolved.", fields: [...FIELDS, ...BY], sample: { ...SAMPLE, by: "Prometheus (production)", byKind: "source" } },
  { type: "alert.suppressed", title: "An alert was suppressed", description: "An alert was suppressed for a while (a maintenance window, a known issue): its repeats are counted and nobody is told.", fields: [...FIELDS, f("minutes", "Minutes", "number"), f("until", "Until", "date"), ...BY], sample: { ...SAMPLE, status: "suppressed", minutes: 120, until: "2026-11-27T19:00:00.000Z", by: "Mariam Al-Sulaiti", byKind: "person" } },
])
  platformEvents.define({ ...def, module: "NOC alert centre" });

class AlertCentre extends EventEmitter {
  #list = [];
  #byId = new Map();
  #open = new Map();
  #loaded = null;
  #write = null;
  #saveTimer = null;
  #changeTimer = null;
  #inFlight = new Set();
  #prunedAt = 0;
  // background: whether a new alert's escalation and triage start by themselves (the tests switch it off).
  options = { background: true };

  constructor() {
    super();
    this.setMaxListeners(0);
  }

  /** Reads the kept alerts (once). */
  load() {
    this.#loaded ??= (async () => {
      const data = await readJson(FILE()).catch(() => null);
      if (data?.version === 1 && Array.isArray(data.alerts)) {
        this.#list = data.alerts.filter((a) => a?.id && a.fingerprint);
        this.#index();
      }
    })();
    return this.#loaded;
  }

  #index() {
    this.#byId = new Map(this.#list.map((a) => [a.id, a]));
    this.#open = new Map();
    for (const a of this.#list) if (ACTIVE.has(a.status) && !this.#open.has(a.fingerprint)) this.#open.set(a.fingerprint, a);
  }

  #save() {
    if (this.#saveTimer) return;
    this.#saveTimer = setTimeout(() => this.flush(), 300);
    this.#saveTimer.unref?.();
  }

  /** Writes the alerts now (what is waiting to be saved). */
  flush() {
    if (this.#saveTimer) clearTimeout(this.#saveTimer);
    this.#saveTimer = null;
    this.#write ??= writeQueue(FILE(), "noc-alerts");
    return this.#write(JSON.stringify({ version: 1, alerts: this.#list }));
  }

  #changed() {
    this.#save();
    if (this.#changeTimer) return;
    this.#changeTimer = setTimeout(() => {
      this.#changeTimer = null;
      this.emit("change");
    }, 250);
    this.#changeTimer.unref?.();
  }

  stop() {
    if (this.#changeTimer) clearTimeout(this.#changeTimer);
    this.#changeTimer = null;
    if (this.#saveTimer) this.flush();
  }

  /** The tests and a reset: no alerts. */
  async reset() {
    this.#list = [];
    this.#index();
    await this.flush();
    this.emit("change");
  }

  // ---------- reading ----------

  /** An alert as it is kept (for the escalation, the triage and the reports), or null. */
  raw(id) {
    return this.#byId.get(String(id ?? "").trim().toUpperCase()) ?? null;
  }

  /** Every alert as kept, newest first (read only). */
  all() {
    return this.#list;
  }

  active() {
    return this.#list.filter((a) => ACTIVE.has(a.status));
  }

  #find(id) {
    const a = this.raw(id);
    if (!a) throw fail(404, `There is no alert ${clip(id, 20) || "with that ID"}`);
    return a;
  }

  #sla(a, now) {
    const s = a.sla ?? {};
    const ackDue = ms(s.ackDueAt);
    const resolveDue = ms(s.resolveDueAt);
    const acked = ms(a.acknowledgedAt);
    const resolved = ms(a.resolvedAt);
    const ackAt = Number.isFinite(acked) ? acked : Number.isFinite(resolved) ? resolved : now;
    const doneAt = Number.isFinite(resolved) ? resolved : now;
    return {
      ackDueAt: s.ackDueAt ?? null,
      resolveDueAt: s.resolveDueAt ?? null,
      ackBreached: Boolean(s.ackBreached) || (Number.isFinite(ackDue) && ackAt > ackDue),
      resolveBreached: Boolean(s.resolveBreached) || (Number.isFinite(resolveDue) && doneAt > resolveDue),
      ackMinutes: s.ackMinutes ?? null,
      resolveMinutes: s.resolveMinutes ?? null,
    };
  }

  /** An alert as the API shows it: `full` with its whole timeline, else the last three entries. */
  view(a, { full = false, now = Date.now() } = {}) {
    if (!a) return null;
    const e = a.escalation;
    return {
      id: a.id,
      fingerprint: a.fingerprint,
      title: a.title,
      description: a.description ?? "",
      severity: a.severity,
      severityLabel: SEVERITY_LABEL[a.severity] ?? a.severity,
      status: a.status,
      source: { ...a.source },
      resource: { ...a.resource },
      service: a.service ?? null,
      count: a.count,
      firstSeenAt: a.firstSeenAt,
      lastSeenAt: a.lastSeenAt,
      createdAt: a.createdAt,
      assignee: a.assignee ? { ...a.assignee } : null,
      acknowledgedAt: a.acknowledgedAt ?? null,
      acknowledgedBy: a.acknowledgedBy ? { ...a.acknowledgedBy } : null,
      escalation: e ? { policyId: e.policyId, policyName: e.policyName, level: e.level, levelName: e.levelName ?? null, nextAt: ACTIVE.has(a.status) && !e.stopped ? (e.nextAt ?? null) : null, stopped: Boolean(e.stopped), levels: e.levels ?? null, maxLevel: e.maxLevel ?? e.level } : null,
      resolvedAt: a.resolvedAt ?? null,
      resolvedBy: a.resolvedBy ? { ...a.resolvedBy } : null,
      resolution: a.resolution ? { ...a.resolution } : null,
      sla: this.#sla(a, now),
      links: { incidentId: null, missionId: null, caseId: null, changeId: null, ticketId: null, ...a.links },
      shift: a.shift ? { ...a.shift } : null,
      agent: a.agent ? { triage: a.agent.triage ?? null, summary: a.agent.summary ?? null, missionId: a.agent.missionId ?? null, by: a.agent.by ?? null, ...(a.agent.at ? { at: a.agent.at } : {}), ...(a.agent.recommendation ? { recommendation: a.agent.recommendation } : {}), ...(a.agent.impact ? { impact: a.agent.impact } : {}), ...(a.agent.runbook ? { runbook: a.agent.runbook } : {}), ...(a.agent.likelyCause ? { likelyCause: a.agent.likelyCause } : {}), ...(a.agent.source ? { source: a.agent.source } : {}), ...(a.agent.related != null ? { related: a.agent.related } : {}) } : null,
      tags: [...(a.tags ?? [])],
      timeline: (full ? a.timeline : a.timeline.slice(-LIST_TIMELINE)).map((t) => ({ ...t })),
      timelineCount: a.timeline.length,
      details: { ...(a.details ?? {}) },
      ...(a.suppressedUntil ? { suppressedUntil: a.suppressedUntil, suppressReason: a.suppressReason ?? null } : {}),
      ...(a.closedAt ? { closedAt: a.closedAt } : {}),
      updatedAt: a.updatedAt ?? a.createdAt,
    };
  }

  get(id) {
    const a = this.raw(id);
    return a ? this.view(a, { full: true }) : null;
  }

  #mine(a, me) {
    if (!me || a.assignee?.kind !== "person") return false;
    return Boolean((me.id && a.assignee.id === me.id) || (me.upn && a.assignee.upn && lower(a.assignee.upn) === lower(me.upn)));
  }

  /** The counts the console's header shows (`identity` for "mine"). */
  counts(identity = null, now = Date.now()) {
    const c = { open: 0, acknowledged: 0, escalated: 0, suppressed: 0, active: 0, resolved24h: 0, critical: 0, breached: 0, mine: 0 };
    for (const a of this.#list) {
      if (ACTIVE.has(a.status)) {
        c.active += 1;
        if (a.status in c) c[a.status] += 1;
        if (a.severity === "critical") c.critical += 1;
        if (a.status !== "suppressed") {
          const s = this.#sla(a, now);
          if (s.ackBreached || s.resolveBreached) c.breached += 1;
        }
        if (this.#mine(a, identity)) c.mine += 1;
      } else if (now - ms(a.resolvedAt) <= DAY) c.resolved24h += 1;
    }
    return c;
  }

  /**
   * The alerts by the console's filters: status (comma list, or "active"), severity, source (IDs or kinds), q (words),
   * assignee ("me", "none" or an ID), from and to (the alert's life overlaps them), limit (200; at most 1,000).
   */
  list(query = {}, identity = null, { now = Date.now() } = {}) {
    const q = query ?? {};
    let statuses = csv(q.status);
    if (statuses.includes("active")) statuses = [...new Set([...statuses.filter((s) => s !== "active"), ...ACTIVE])];
    const severities = csv(q.severity).filter((s) => SEVERITIES.includes(s));
    const sources = csv(q.source);
    const words = lower(q.q).split(/\s+/).filter(Boolean).slice(0, 6);
    const assignee = clip(q.assignee, 120);
    const from = ms(q.from);
    const to = ms(q.to);
    const limit = Math.max(1, Math.min(1000, Math.round(Number(q.limit)) || 200));
    const matched = this.#list.filter((a) => {
      if (statuses.length && !statuses.includes(a.status)) return false;
      if (severities.length && !severities.includes(a.severity)) return false;
      if (sources.length && !sources.includes(lower(a.source?.id)) && !sources.includes(lower(a.source?.kind))) return false;
      if (assignee === "me" && !this.#mine(a, identity)) return false;
      if (assignee === "none" && a.assignee) return false;
      if (assignee && !["me", "none"].includes(assignee) && a.assignee?.id !== assignee && lower(a.assignee?.upn) !== lower(assignee)) return false;
      if (Number.isFinite(from) && (ms(a.resolvedAt) || now) < from) return false;
      if (Number.isFinite(to) && ms(a.createdAt) > to) return false;
      if (words.length) {
        const hay = lower([a.id, a.title, a.description, a.resource?.name, a.resource?.site, a.resource?.segment, a.service, a.source?.name, a.fingerprint, ...(a.tags ?? []), a.assignee?.name].filter(Boolean).join(" "));
        if (!words.every((w) => hay.includes(w))) return false;
      }
      return true;
    });
    matched.sort((a, b) => {
      const ra = STATUS_RANK[a.status] ?? 9;
      const rb = STATUS_RANK[b.status] ?? 9;
      const activeA = ACTIVE.has(a.status);
      const activeB = ACTIVE.has(b.status);
      if (activeA !== activeB) return activeA ? -1 : 1;
      if (activeA) return (SEVERITY_RANK[b.severity] ?? 0) - (SEVERITY_RANK[a.severity] ?? 0) || ra - rb || String(b.lastSeenAt).localeCompare(String(a.lastSeenAt));
      return String(b.resolvedAt ?? b.createdAt).localeCompare(String(a.resolvedAt ?? a.createdAt));
    });
    return { alerts: matched.slice(0, limit).map((a) => this.view(a, { now })), counts: this.counts(identity, now), total: matched.length, generatedAt: iso(now) };
  }

  /** Other alerts on the same resource, cable or site (open, or of the same day), newest first. */
  related(a, { limit = 10, hours = 24 } = {}) {
    const name = lower(a.resource?.name);
    const segment = lower(a.resource?.segment);
    const site = lower(a.resource?.site);
    const at = ms(a.createdAt);
    return this.#list
      .filter((x) => x.id !== a.id && (ACTIVE.has(x.status) || Math.abs(ms(x.createdAt) - at) <= hours * H))
      .filter((x) => (name && lower(x.resource?.name) === name) || (segment && lower(x.resource?.segment) === segment) || (site && lower(x.resource?.site) === site))
      .slice(0, limit);
  }

  /** One alert in full, with the related alerts and its incident. */
  async detail(id, { now = Date.now() } = {}) {
    await this.load();
    const a = this.#find(id);
    return { alert: this.view(a, { full: true, now }), related: this.related(a).map((x) => this.view(x, { now })), incident: await this.#incidentOf(a) };
  }

  async #incidentOf(a) {
    const id = a.links?.incidentId;
    if (!id) return null;
    if (id.startsWith("MI-")) {
      try {
        const { qnbn } = await import("../qnbn.js");
        const mi = qnbn.incidents().find((i) => i.id === id);
        if (mi) return { id: mi.id, title: mi.title, status: mi.status };
      } catch {
        // QNBN's records are optional here.
      }
    }
    return a.incident ? { ...a.incident } : { id, title: null, status: null };
  }

  /** The Alert centre's header and charts: counts, by severity and source, the last 24 hours, today and who is on call. */
  summary(identity = null, { now = Date.now() } = {}) {
    const active = this.#list.filter((a) => ACTIVE.has(a.status));
    const bySource = new Map();
    for (const a of this.#list) {
      const s = bySource.get(a.source.id) ?? { id: a.source.id, name: a.source.name, kind: a.source.kind, open: 0, last24h: 0 };
      if (ACTIVE.has(a.status)) s.open += 1;
      if (now - ms(a.createdAt) <= DAY) s.last24h += 1;
      bySource.set(a.source.id, s);
    }
    const hour0 = Math.floor((now - 23 * H) / H) * H;
    const trend = Array.from({ length: 24 }, (_, i) => ({ at: iso(hour0 + i * H), raised: 0, resolved: 0 }));
    for (const a of this.#list) {
      const c = Math.floor((ms(a.createdAt) - hour0) / H);
      if (c >= 0 && c < 24) trend[c].raised += 1;
      const r = Math.floor((ms(a.resolvedAt) - hour0) / H);
      if (r >= 0 && r < 24) trend[r].resolved += 1;
    }
    const midnight = zoneTime(zoneDay(now), 0);
    const today = this.#list.filter((a) => ms(a.createdAt) >= midnight);
    const resolvedToday = this.#list.filter((a) => ms(a.resolvedAt) >= midnight);
    const ackTimes = today.filter((a) => a.acknowledgedAt).map((a) => minutesBetween(a.createdAt, a.acknowledgedAt));
    const fixTimes = resolvedToday.map((a) => minutesBetween(a.createdAt, a.resolvedAt));
    const eligible = today.filter((a) => a.acknowledgedAt || a.resolvedAt || now > ms(a.sla?.ackDueAt));
    let onCall = null;
    try {
      onCall = shifts.onCallSummary(now);
    } catch {
      onCall = null;
    }
    return {
      counts: this.counts(identity, now),
      bySeverity: SEVERITIES.map((severity) => ({ severity, open: active.filter((a) => a.severity === severity).length })),
      bySource: [...bySource.values()].sort((a, b) => b.open - a.open || b.last24h - a.last24h || a.name.localeCompare(b.name)),
      trend,
      today: {
        raised: today.length,
        resolved: resolvedToday.length,
        mttaMin: avg(ackTimes.filter((x) => x != null)),
        mttrMin: avg(fixTimes.filter((x) => x != null)),
        ackSlaPct: eligible.length ? Math.round((100 * eligible.filter((a) => !this.#sla(a, now).ackBreached).length) / eligible.length) : null,
        agentTriaged: today.filter((a) => a.agent?.triage === "done").length,
      },
      onCall,
      generatedAt: iso(now),
    };
  }

  // ---------- raising ----------

  /** An alert's input made clean: title, severity, source, resource (with the twin's names), fingerprint… */
  #clean(input, now) {
    const i = input && typeof input === "object" ? input : {};
    const title = clip(i.title, 200);
    if (!title) throw fail(400, "An alert needs a title");
    const source = { id: clip(i.source?.id, 40) || "manual", kind: clip(i.source?.kind, 40) || "manual", name: clip(i.source?.name, 80) || "NOC" };
    const resource = enrichResource(i.resource);
    const check = clip(i.check || title, 160);
    const fired = ms(i.firedAt);
    const details = {};
    for (const [k, v] of Object.entries(i.details && typeof i.details === "object" ? i.details : {})) {
      if (Object.keys(details).length >= 20) break;
      if (v === null || v === undefined || v === "" || SECRET.test(k)) continue;
      details[clip(k, 60)] = clip(typeof v === "object" ? JSON.stringify(v) : v, 200);
    }
    const links = {};
    for (const k of LINK_KEYS) if (i.links?.[k]) links[k] = clip(i.links[k], k === "sourceUrl" ? 600 : 80);
    if (i.url && /^https?:\/\//i.test(i.url)) links.sourceUrl = clip(i.url, 600);
    return {
      title,
      description: clip(i.description, 4000),
      severity: SEVERITIES.includes(i.severity) ? i.severity : "warning",
      source,
      resource,
      service: clip(i.service, 80) || null,
      tags: [...new Set((Array.isArray(i.tags) ? i.tags : []).map((t) => clip(t, 60).toLowerCase()).filter(Boolean))].slice(0, 12),
      fingerprint: clip(i.fingerprint, 240) || `${source.id}:${lower(resource.name) || "-"}:${lower(check)}`,
      details,
      links,
      incident: i.incident && typeof i.incident === "object" ? { id: clip(i.incident.id, 40), title: clip(i.incident.title, 160) || null, status: clip(i.incident.status, 20) || null } : null,
      firedAt: Number.isFinite(fired) && fired <= now + MIN && fired >= now - 7 * DAY ? iso(Math.min(fired, now)) : null,
      timelineText: clip(i.timelineText, 300) || null,
      actor: i.actor ?? null,
    };
  }

  #note(a, kind, text, actor = null, extra = {}) {
    a.timeline.push({ at: iso(extra.now ?? Date.now()), kind, by: actor?.name ?? null, byKind: actor?.kind ?? "system", text: clip(text, 600), ...Object.fromEntries(Object.entries(extra).filter(([k]) => k !== "now")) });
    if (a.timeline.length > MAX_TIMELINE) a.timeline = [a.timeline[0], ...a.timeline.slice(-(MAX_TIMELINE - 1))];
    a.updatedAt = iso(extra.now ?? Date.now());
  }

  #fresh(policy, now) {
    return { policyId: policy.id, policyName: policy.name, level: 0, levelName: null, levels: policy.levels.length, nextAt: iso(now + (policy.levels[0]?.afterMinutes ?? 0) * MIN), stopped: false, startedAt: iso(now), lastAt: null, repeats: {}, maxLevel: 0 };
  }

  #setSla(a, policy, from) {
    const t = alertEscalation.slaFor(policy, a.severity);
    a.sla = { ackMinutes: t.ackMinutes, resolveMinutes: t.resolveMinutes, ackDueAt: iso(from + t.ackMinutes * MIN), resolveDueAt: iso(from + t.resolveMinutes * MIN), ackBreached: false, resolveBreached: false };
  }

  #publish(type, a, extra = {}, actor = null, summary = null) {
    platformEvents.publish(
      type,
      { alertId: a.id, title: a.title, severity: a.severity, status: a.status, source: a.source.name, sourceId: a.source.id, sourceKind: a.source.kind, resource: a.resource?.name ?? null, site: a.resource?.site ?? null, segment: a.resource?.segment ?? null, service: a.service ?? null, tags: a.tags ?? [], count: a.count, ...extra },
      {
        source: "NOC alert centre",
        subject: { kind: "alert", id: a.id, name: a.title },
        actor: actor ? { kind: actor.kind === "source" ? "service" : actor.kind, name: actor.name, id: actor.id ?? null } : { kind: "service", name: a.source.name, id: a.source.id },
        correlationId: a.id,
        summary: summary ?? `${SEVERITY_LABEL[a.severity]} alert ${a.id}: ${a.title}`,
      },
    );
  }

  #soon(fn) {
    if (!this.options.background) return;
    setImmediate(() => Promise.resolve().then(fn).catch((error) => console.warn("[noc alerts]", error.message)));
  }

  /**
   * Raises an alert ({ title, severity, description, source: { id, kind, name }, resource: { name, type, site, segment },
   * service, tags, fingerprint, check, links, details, url, firedAt, incident, timelineText, actor }): an open alert with
   * the same fingerprint counts one more, a resolved one of the last minutes reopens, else a new alert. Returns
   * { alert, created, reopened }.
   */
  raise(input, { now = Date.now() } = {}) {
    const n = this.#clean(input, now);
    const open = this.#open.get(n.fingerprint);
    if (open && ACTIVE.has(open.status)) return { alert: this.view(this.#repeat(open, n, now), { now }), created: false, reopened: false };
    const reopenMin = alertSetting("reopenMinutes", 10);
    if (reopenMin > 0) {
      const recent = this.#list.find((a) => a.fingerprint === n.fingerprint && a.status === "resolved" && now - ms(a.resolvedAt) <= reopenMin * MIN);
      if (recent) return { alert: this.view(this.#reopenOnRepeat(recent, n, now), { now }), created: false, reopened: true };
    }
    return { alert: this.view(this.#create(n, now), { now }), created: true, reopened: false };
  }

  #create(n, now) {
    let id;
    do id = `AL-${randomBytes(3).toString("hex").toUpperCase()}`;
    while (this.#byId.has(id));
    const policy = alertEscalation.match(n);
    const created = iso(now);
    const triage = alertEscalation.autoTriage(policy);
    const a = {
      id,
      fingerprint: n.fingerprint,
      title: n.title,
      description: n.description,
      severity: n.severity,
      status: "open",
      source: n.source,
      resource: n.resource,
      service: n.service,
      count: 1,
      firstSeenAt: n.firedAt ?? created,
      lastSeenAt: created,
      createdAt: created,
      assignee: null,
      acknowledgedAt: null,
      acknowledgedBy: null,
      escalation: policy ? this.#fresh(policy, now) : null,
      resolvedAt: null,
      resolvedBy: null,
      resolution: null,
      sla: null,
      links: { incidentId: null, missionId: null, caseId: null, changeId: null, ticketId: null, ...n.links },
      shift: shifts.stampAt(now),
      agent: triage ? { triage: "pending", summary: null, missionId: null, by: agentName("operations") } : null,
      tags: n.tags,
      details: n.details,
      timeline: [],
      updatedAt: created,
      ...(n.incident ? { incident: n.incident } : {}),
    };
    this.#setSla(a, policy, now);
    this.#note(a, "raised", n.timelineText ?? `Raised by ${n.source.name}${n.resource.name ? ` on ${n.resource.name}` : ""}`, n.actor ?? { kind: "source", name: n.source.name }, { now });
    if (!policy) this.#note(a, "notified", "No escalation policy matches this alert (NOC › Escalation): nobody is told", null, { now, ok: false });
    this.#list.unshift(a);
    this.#byId.set(a.id, a);
    this.#open.set(a.fingerprint, a);
    this.#prune(now);
    this.#changed();
    this.#publish("alert.raised", a, { fingerprint: a.fingerprint, incidentId: a.links.incidentId, missionId: a.links.missionId, policy: policy?.name ?? null }, n.actor ?? null, `${SEVERITY_LABEL[a.severity]} alert raised by ${a.source.name}: ${a.title}`);
    if (policy) this.#soon(() => this.escalateDue(Date.now(), { ids: [a.id] }));
    if (triage) this.#soon(() => this.triage(a.id, { auto: true }));
    return a;
  }

  #merge(a, n) {
    if (n.description && n.description !== a.description) a.description = n.description;
    a.tags = [...new Set([...(a.tags ?? []), ...n.tags])].slice(0, 12);
    a.details = { ...(a.details ?? {}), ...n.details };
    for (const [k, v] of Object.entries(n.links)) if (v && !a.links[k]) a.links[k] = v;
    if (n.service && !a.service) a.service = n.service;
    for (const k of ["site", "segment"]) if (n.resource[k] && !a.resource[k]) a.resource[k] = n.resource[k];
  }

  #repeat(a, n, now) {
    a.count += 1;
    a.lastSeenAt = iso(now);
    this.#merge(a, n);
    const last = a.timeline.at(-1);
    const text = `Fired again: ${plural(a.count, "time")} in all`;
    if (last?.kind === "repeated" && !last.severity) Object.assign(last, { at: iso(now), text });
    else this.#note(a, "repeated", text, { kind: "source", name: n.source.name }, { now });
    if ((SEVERITY_RANK[n.severity] ?? 0) > (SEVERITY_RANK[a.severity] ?? 0)) {
      const before = a.severity;
      a.severity = n.severity;
      this.#note(a, "repeated", `Severity raised to ${SEVERITY_LABEL[a.severity]} (it was ${SEVERITY_LABEL[before]})`, { kind: "source", name: n.source.name }, { now, severity: a.severity });
      if (!a.acknowledgedAt && a.status !== "suppressed") {
        const policy = alertEscalation.match(a);
        if (policy && policy.id !== a.escalation?.policyId) {
          a.escalation = this.#fresh(policy, now);
          this.#setSla(a, policy, ms(a.createdAt));
          this.#note(a, "escalated", `Now under the escalation policy “${policy.name}”`, null, { now });
          this.#soon(() => this.escalateDue(Date.now(), { ids: [a.id] }));
        }
      }
    }
    a.updatedAt = iso(now);
    this.#changed();
    return a;
  }

  #reopenOnRepeat(a, n, now) {
    const after = Math.max(1, Math.round((now - ms(a.resolvedAt)) / MIN));
    a.count += 1;
    a.lastSeenAt = iso(now);
    this.#merge(a, n);
    if ((SEVERITY_RANK[n.severity] ?? 0) > (SEVERITY_RANK[a.severity] ?? 0)) a.severity = n.severity;
    this.#reopen(a, now);
    this.#note(a, "reopened", `Fired again ${plural(after, "minute")} after it was resolved: reopened`, { kind: "source", name: n.source.name }, { now });
    this.#changed();
    this.#publish("alert.reopened", a, { by: n.source.name, byKind: "source" }, { kind: "source", name: n.source.name, id: n.source.id }, `Alert ${a.id} reopened: it fired again`);
    return a;
  }

  #reopen(a, now) {
    Object.assign(a, { status: "open", resolvedAt: null, resolvedBy: null, resolution: null, acknowledgedAt: null, acknowledgedBy: null, closedAt: null, suppressedUntil: null, suppressReason: null });
    const policy = alertEscalation.match(a);
    a.escalation = policy ? this.#fresh(policy, now) : null;
    this.#setSla(a, policy, now);
    this.#open.set(a.fingerprint, a);
    if (policy) this.#soon(() => this.escalateDue(Date.now(), { ids: [a.id] }));
  }

  /** The source says a problem is over: its open alert with that fingerprint is resolved (null when there is none). */
  resolveByFingerprint(fingerprint, { by = null, code = "auto-cleared", note = null, now = Date.now() } = {}) {
    const a = this.#open.get(String(fingerprint ?? ""));
    if (!a || !ACTIVE.has(a.status)) return null;
    this.#resolve(a, by ?? { kind: "source", name: a.source.name, id: a.source.id }, code, note, now);
    return this.view(a, { full: true, now });
  }

  /** Every open alert a test picks resolved (the network twin's reset). */
  resolveWhere(test, { by, code = "auto-cleared", note = null, now = Date.now() } = {}) {
    const hit = this.#list.filter((a) => ACTIVE.has(a.status) && test(a));
    for (const a of hit) this.#resolve(a, by ?? { kind: "source", name: a.source.name }, code, note, now);
    return hit.map((a) => a.id);
  }

  /** A person raises an alert in the console. */
  createManual(body, actor, { now = Date.now() } = {}) {
    const b = body && typeof body === "object" ? body : {};
    const title = clip(b.title, 200);
    if (title.length < 3) throw fail(400, "Title: what is wrong, in a few words");
    if (!SEVERITIES.includes(b.severity)) throw fail(400, `Severity: ${SEVERITIES.join(", ")}`);
    const r = b.resource && typeof b.resource === "object" ? b.resource : {};
    if (r.type && !RESOURCE_TYPES.includes(r.type)) throw fail(400, `Resource type: ${RESOURCE_TYPES.join(", ")}`);
    if (b.tags !== undefined && !Array.isArray(b.tags)) throw fail(400, "Tags: a list of words");
    const out = this.raise({ title, severity: b.severity, description: b.description, source: { id: "manual", kind: "manual", name: "Raised in the NOC" }, resource: { name: r.name, type: r.type ?? null, site: r.site, segment: r.segment }, service: b.service, tags: b.tags, actor, timelineText: `Raised by ${actor?.name ?? "a person"} in the NOC` }, { now });
    return { alert: this.view(this.raw(out.alert.id), { full: true, now }) };
  }

  // ---------- what people (and agents) do ----------

  #actor(actor) {
    return actor && typeof actor === "object" ? { kind: actor.kind ?? "person", id: actor.id ?? null, name: clip(actor.name, 120) || "Someone", upn: actor.upn ?? null } : { kind: "system", id: null, name: "NOC alert centre", upn: null };
  }

  #stopEscalation(a) {
    if (a.escalation) Object.assign(a.escalation, { stopped: true, nextAt: null });
  }

  acknowledge(id, actor, { note = null, now = Date.now() } = {}) {
    const a = this.#find(id);
    if (!ACTIVE.has(a.status)) throw fail(409, `${a.id} is ${a.status}: reopen it first`);
    if (a.status === "acknowledged") return this.view(a, { full: true, now });
    const who = this.#actor(actor);
    const first = !a.acknowledgedAt;
    if (first) Object.assign(a, { acknowledgedAt: iso(now), acknowledgedBy: { name: who.name, kind: who.kind, ...(who.id ? { id: who.id } : {}) } });
    Object.assign(a, { status: "acknowledged", suppressedUntil: null, suppressReason: null });
    this.#stopEscalation(a);
    const text = clip(note, 300);
    this.#note(a, "acknowledged", `${first ? "Acknowledged" : "Acknowledged again"} by ${who.name}${text ? `: ${text}` : ""}`, who, { now });
    this.#changed();
    this.#publish("alert.acknowledged", a, { by: who.name, byKind: who.kind, minutes: round1(minutesBetween(a.createdAt, a.acknowledgedAt)) }, who, `Alert ${a.id} acknowledged by ${who.name}`);
    return this.view(a, { full: true, now });
  }

  /** Who an assignment names: a person of the rota or the directory ("me": the person asking), or an AI agent. */
  async #assignee(spec, actor) {
    const s = spec && typeof spec === "object" ? spec : {};
    const ref = clip(s.id, 120);
    if (s.kind === "agent") {
      const ag = AGENTS[ref] ?? Object.values(AGENTS).find((x) => lower(x?.name) === lower(ref));
      if (!ag) throw fail(400, "Choose one of the AI agents");
      return { kind: "agent", id: ag.key, name: ag.name, upn: null };
    }
    if (s.kind !== "person") throw fail(400, "Assign to a person ({ kind: \"person\", id }) or an AI agent ({ kind: \"agent\", id })");
    if ((ref === "me" || (actor?.id && ref === actor.id)) && actor?.name) return { kind: "person", id: actor.id ?? null, name: actor.name, upn: actor.upn ?? null };
    const member = shifts.member(ref);
    if (member) return { kind: "person", id: member.id, name: member.name, upn: member.upn ?? null };
    try {
      const { directory } = await import("../directory.js");
      const u = directory.user(ref) ?? directory.byUpn(ref);
      if (u && u.accountEnabled !== false) return { kind: "person", id: u.id, name: u.displayName, upn: u.userPrincipalName ?? null };
    } catch {
      // The directory is optional here.
    }
    throw fail(400, "Choose a person of the directory or the NOC rota");
  }

  async assign(id, spec, actor, { now = Date.now() } = {}) {
    const a = this.#find(id);
    if (!ACTIVE.has(a.status)) throw fail(409, `${a.id} is ${a.status}: reopen it first`);
    const who = await this.#assignee(spec, actor);
    if (a.assignee && a.assignee.kind === who.kind && a.assignee.id === who.id) return this.view(a, { full: true, now });
    const by = this.#actor(actor);
    a.assignee = who;
    this.#note(a, "assigned", `Assigned to ${who.name}${who.kind === "agent" ? " (AI agent)" : ""}${actor ? ` by ${by.name}` : ""}`, by, { now });
    this.#changed();
    this.#publish("alert.assigned", a, { assignee: who.name, assigneeKind: who.kind, by: by.name, byKind: by.kind }, by, `Alert ${a.id} assigned to ${who.name}`);
    if (who.kind === "agent" && !["running", "done"].includes(a.agent?.triage)) this.#soon(() => this.triage(a.id, { agent: who.id, auto: true }));
    return this.view(a, { full: true, now });
  }

  /** A person escalates now: the next level of the policy is told (an acknowledged alert stays with its owner). */
  async escalate(id, actor, { note = null, now = Date.now(), waitMs = 12_000 } = {}) {
    const a = this.#find(id);
    if (!ACTIVE.has(a.status)) throw fail(409, `${a.id} is ${a.status}: reopen it first`);
    if (a.status === "suppressed") throw fail(409, `${a.id} is suppressed until ${a.suppressedUntil}: acknowledge it to end the suppression first`);
    const policy = this.#policyOf(a);
    if (!policy) throw fail(409, "No escalation policy matches this alert: add one in NOC › Escalation");
    if (!a.escalation || a.escalation.policyId !== policy.id) a.escalation = this.#fresh(policy, ms(a.createdAt));
    const done = this.#fire(a, now, { manual: true, actor: this.#actor(actor), note: clip(note, 300) || null, policy });
    await Promise.race([done, new Promise((resolve) => setTimeout(resolve, waitMs).unref?.())]);
    return this.view(a, { full: true, now });
  }

  resolve(id, actor, { code, note = null, now = Date.now() } = {}) {
    if (!RESOLUTION_CODES.includes(code)) throw fail(400, `Resolution code: ${RESOLUTION_CODES.join(", ")}`);
    const a = this.#find(id);
    if (!ACTIVE.has(a.status)) throw fail(409, `${a.id} is ${a.status} already`);
    this.#resolve(a, this.#actor(actor), code, clip(note, 500) || null, now);
    return this.view(a, { full: true, now });
  }

  #resolve(a, who, code, note, now) {
    Object.assign(a, { status: "resolved", resolvedAt: iso(now), resolvedBy: { name: who.name, kind: who.kind, ...(who.id ? { id: who.id } : {}) }, resolution: { code, note: note ?? null }, suppressedUntil: null, suppressReason: null });
    this.#stopEscalation(a);
    if (this.#open.get(a.fingerprint) === a) this.#open.delete(a.fingerprint);
    if (a.agent?.triage === "pending") a.agent.triage = null;
    if (a.incident && who.kind === "source") a.incident.status = "resolved";
    this.#note(a, "resolved", `Resolved by ${who.name}: ${CODE_LABEL[code] ?? code}${note ? ` · ${note}` : ""}`, who, { now });
    this.#changed();
    this.#publish("alert.resolved", a, { by: who.name, byKind: who.kind, code, minutes: round1(minutesBetween(a.createdAt, a.resolvedAt)) }, who, `Alert ${a.id} resolved by ${who.name}: ${CODE_LABEL[code] ?? code}`);
  }

  reopen(id, actor, { note = null, now = Date.now() } = {}) {
    const a = this.#find(id);
    if (ACTIVE.has(a.status)) throw fail(409, `${a.id} is still ${a.status}`);
    const other = this.#open.get(a.fingerprint);
    if (other && other !== a && ACTIVE.has(other.status)) throw fail(409, `${other.id} is open for the same problem: work on that one`);
    const who = this.#actor(actor);
    this.#reopen(a, now);
    const text = clip(note, 300);
    this.#note(a, "reopened", `Reopened by ${who.name}${text ? `: ${text}` : ""}`, who, { now });
    this.#changed();
    this.#publish("alert.reopened", a, { by: who.name, byKind: who.kind }, who, `Alert ${a.id} reopened by ${who.name}`);
    return this.view(a, { full: true, now });
  }

  comment(id, actor, { text, now = Date.now() } = {}) {
    const words = clip(text, 2000);
    if (!words) throw fail(400, "Write the comment");
    const a = this.#find(id);
    const who = this.#actor(actor);
    this.#note(a, "comment", words, who, { now });
    this.#changed();
    return this.view(a, { full: true, now });
  }

  suppress(id, actor, { minutes, reason, now = Date.now() } = {}) {
    const m = Number(minutes);
    if (!Number.isInteger(m) || m < 5 || m > 10080) throw fail(400, "Minutes: a whole number from 5 to 10,080 (a week)");
    const why = clip(reason, 200);
    if (!why) throw fail(400, "Reason: why it is suppressed (a maintenance window, a known issue…)");
    const a = this.#find(id);
    if (!ACTIVE.has(a.status)) throw fail(409, `${a.id} is ${a.status}: reopen it first`);
    const who = this.#actor(actor);
    Object.assign(a, { status: "suppressed", suppressedUntil: iso(now + m * MIN), suppressReason: why });
    if (a.escalation) a.escalation.nextAt = null;
    this.#note(a, "suppressed", `Suppressed for ${plural(m, "minute")} by ${who.name}: ${why}`, who, { now });
    this.#changed();
    this.#publish("alert.suppressed", a, { minutes: m, until: a.suppressedUntil, by: who.name, byKind: who.kind }, who, `Alert ${a.id} suppressed for ${m} minutes by ${who.name}`);
    return this.view(a, { full: true, now });
  }

  /** Acknowledge, resolve or assign several alerts at once: { alerts, errors }. */
  async bulk(body, actor, { now = Date.now() } = {}) {
    const b = body && typeof body === "object" ? body : {};
    const ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).map((x) => clip(x, 20).toUpperCase()).filter(Boolean))];
    if (!ids.length) throw fail(400, "Choose the alerts (ids)");
    if (ids.length > 200) throw fail(400, "At most 200 alerts at once");
    if (!["acknowledge", "resolve", "assign"].includes(b.action)) throw fail(400, "Action: acknowledge, resolve or assign");
    if (b.action === "resolve" && !RESOLUTION_CODES.includes(b.code)) throw fail(400, `Resolution code: ${RESOLUTION_CODES.join(", ")}`);
    if (b.action === "assign") await this.#assignee(b.assignee, actor);
    const done = [];
    const errors = [];
    for (const id of ids) {
      try {
        const a = this.raw(id);
        if (!a) throw fail(404, `There is no alert ${id}`);
        if (b.action === "acknowledge") {
          if (a.status !== "acknowledged") this.acknowledge(id, actor, { note: b.note, now });
        } else if (b.action === "resolve") this.resolve(id, actor, { code: b.code, note: b.note, now });
        else await this.assign(id, b.assignee, actor, { now });
        done.push(a);
      } catch (error) {
        errors.push({ id, error: error.message });
      }
    }
    // As a list shows them: each with the last three entries of its timeline.
    return { alerts: done.map((a) => this.view(a, { now })), errors };
  }

  /** The NOC agent (or `agent`) triages an alert now (server/noc/alert-centre-playbooks.js). */
  async triage(id, options = {}) {
    const a = this.#find(id);
    if (!ACTIVE.has(a.status) && !options.force) throw fail(409, `${a.id} is ${a.status}: reopen it to triage it again`);
    const { triageAlert } = await import("./alert-centre-playbooks.js");
    return triageAlert(a.id, options);
  }

  /** The triage's state and result on an alert (with a timeline entry when there is `text`). */
  setAgent(id, patch, { text = null, actor = null, now = Date.now() } = {}) {
    const a = this.#find(id);
    a.agent = { triage: null, summary: null, missionId: null, by: agentName("operations"), ...(a.agent ?? {}), ...patch };
    if (text) this.#note(a, "agent", text, actor ?? { kind: "agent", name: a.agent.by }, { now });
    a.updatedAt = iso(now);
    this.#changed();
    return this.view(a, { full: true, now });
  }

  /** Links an alert to an incident, a mission, a case, a change or a ticket (with a timeline entry when there is `text`). */
  link(id, patch, { text = null, actor = null, incident = null, now = Date.now() } = {}) {
    const a = this.#find(id);
    let changed = false;
    for (const k of LINK_KEYS) {
      const v = patch?.[k];
      if (v && a.links[k] !== v) {
        a.links[k] = clip(v, k === "sourceUrl" ? 600 : 80);
        changed = true;
      }
    }
    if (incident) {
      a.incident = { ...(a.incident ?? {}), ...incident };
      changed = true;
    }
    if (!changed) return this.view(a, { full: true, now });
    if (text) this.#note(a, "linked", text, actor, { now });
    this.#changed();
    return this.view(a, { full: true, now });
  }

  // ---------- escalation (the loop: server/noc/alert-escalation.js) ----------

  #policyOf(a) {
    const kept = a.escalation?.policyId ? alertEscalation.get(a.escalation.policyId) : null;
    return kept?.enabled ? kept : alertEscalation.match(a);
  }

  #nextAt(a, policy) {
    const e = a.escalation;
    if (!e || e.stopped || a.acknowledgedAt || !["open", "escalated"].includes(a.status)) return null;
    const times = [];
    const next = policy.levels[e.level];
    if (next) times.push(ms(e.startedAt) + next.afterMinutes * MIN);
    const current = e.level > 0 ? policy.levels[e.level - 1] : null;
    if (current?.repeatMinutes > 0 && (e.repeats?.[e.level] ?? 0) < MAX_REPEATS && e.lastAt) times.push(ms(e.lastAt) + current.repeatMinutes * MIN);
    return times.length ? iso(Math.min(...times)) : null;
  }

  #due(a, now) {
    const e = a.escalation;
    return Boolean(e && !e.stopped && !a.acknowledgedAt && ["open", "escalated"].includes(a.status) && e.nextAt && ms(e.nextAt) <= now && !this.#inFlight.has(a.id));
  }

  /** Tells the level that is due (or the next one, when a person escalates) and keeps every delivery in the timeline. */
  async #fire(a, now, { manual = false, actor = null, note = null, policy = null } = {}) {
    if (this.#inFlight.has(a.id)) return [];
    const p = policy ?? this.#policyOf(a);
    if (!p?.levels?.length) {
      this.#stopEscalation(a);
      return [];
    }
    if (!a.escalation || a.escalation.policyId !== p.id) a.escalation = this.#fresh(p, ms(a.createdAt));
    const e = a.escalation;
    const nextLevel = p.levels[e.level];
    let target;
    let repeat = false;
    if (manual) {
      target = nextLevel ? e.level + 1 : Math.max(1, e.level);
      repeat = !nextLevel && e.level > 0;
    } else if (nextLevel && ms(e.startedAt) + nextLevel.afterMinutes * MIN <= now) target = e.level + 1;
    else if (e.level > 0) {
      target = e.level;
      repeat = true;
    } else return [];
    const level = p.levels[target - 1];
    Object.assign(e, { policyName: p.name, levels: p.levels.length, level: target, levelName: level.name, lastAt: iso(now), maxLevel: Math.max(e.maxLevel ?? 0, target) });
    if (repeat) e.repeats = { ...(e.repeats ?? {}), [target]: (e.repeats?.[target] ?? 0) + 1 };
    if (manual) {
      a.status = "escalated";
      e.stopped = Boolean(a.acknowledgedAt);
    } else if (target >= 2 && a.status === "open") a.status = "escalated";
    e.nextAt = this.#nextAt(a, p);
    if (manual) this.#note(a, "escalated", `Escalated by ${actor?.name ?? "a person"} to level ${target} · ${level.name}${note ? `: ${note}` : ""}`, actor, { now, level: target });
    else if (repeat) this.#note(a, "escalated", `Reminder to level ${target} · ${level.name} (${e.repeats[target]} of ${MAX_REPEATS}): not acknowledged yet`, null, { now, level: target });
    else if (target >= 2) this.#note(a, "escalated", `Escalated to level ${target} · ${level.name}: not acknowledged after ${plural(level.afterMinutes, "minute")}`, null, { now, level: target });
    this.#changed();
    this.#inFlight.add(a.id);
    let deliveries = [];
    try {
      deliveries = await alertEscalation.deliver(this.view(a, { now }), level, { now, repeat, levelNumber: target, policy: p });
    } catch (error) {
      deliveries = [{ to: level.name, channel: null, ok: false, detail: clip(error.message, 200) }];
    } finally {
      this.#inFlight.delete(a.id);
    }
    const at = Date.now();
    for (const d of deliveries) {
      const how = d.channel ? CHANNEL_LABEL[d.channel] ?? d.channel : null;
      const text = d.channel === "agent" ? `${d.to}: ${d.detail ?? (d.ok ? "handed the alert" : "could not take it")}` : d.ok ? `Notified ${d.to} by ${how}${d.detail ? ` · ${d.detail}` : ""}` : how ? `Could not notify ${d.to} by ${how}: ${d.detail ?? "not delivered"}` : `Could not notify ${d.to}: ${d.detail ?? "not delivered"}`;
      this.#note(a, "notified", text, { kind: "system", name: "NOC alert centre" }, { now: at, ok: Boolean(d.ok), channel: d.channel ?? null, level: target, ...(d.held ? { held: true } : {}) });
    }
    this.#changed();
    if (target >= 2 || manual) {
      const delivered = deliveries.filter((d) => d.ok).length;
      this.#publish("alert.escalated", a, { level: target, levelName: level.name, delivered, failed: deliveries.length - delivered, manual, by: actor?.name ?? null, byKind: actor?.kind ?? "system" }, actor, `Alert ${a.id} escalated to level ${target} (${level.name}): ${delivered} of ${deliveries.length} delivered`);
    }
    return deliveries;
  }

  #unsuppress(a, now) {
    Object.assign(a, { suppressedUntil: null, suppressReason: null, status: a.acknowledgedAt ? "acknowledged" : "open" });
    this.#note(a, "suppressed", "The suppression ended", null, { now });
    if (!a.acknowledgedAt) {
      const policy = this.#policyOf(a);
      a.escalation = policy ? this.#fresh(policy, now) : null;
    }
  }

  #markBreaches(a, now) {
    const s = a.sla;
    if (!s) return false;
    let changed = false;
    if (!s.ackBreached && !a.acknowledgedAt && now > ms(s.ackDueAt)) {
      s.ackBreached = true;
      this.#note(a, "comment", `Not acknowledged within the ${s.ackMinutes ?? "?"}-minute target`, null, { now, sla: "ack" });
      changed = true;
    }
    if (!s.resolveBreached && now > ms(s.resolveDueAt)) {
      s.resolveBreached = true;
      this.#note(a, "comment", `Not resolved within the ${s.resolveMinutes ?? "?"}-minute target`, null, { now, sla: "resolve" });
      changed = true;
    }
    return changed;
  }

  #prune(now) {
    const keep = alertSetting("retentionDays", 90) * DAY;
    let list = this.#list.filter((a) => ACTIVE.has(a.status) || ms(a.resolvedAt ?? a.updatedAt ?? a.createdAt) > now - keep);
    if (list.length > MAX_ALERTS) {
      const active = list.filter((a) => ACTIVE.has(a.status));
      const done = list.filter((a) => !ACTIVE.has(a.status));
      list = [...active, ...done.slice(0, Math.max(0, MAX_ALERTS - active.length))].sort((x, y) => String(y.createdAt).localeCompare(String(x.createdAt)));
    }
    if (list.length !== this.#list.length) {
      this.#list = list;
      this.#index();
    }
  }

  /**
   * One turn of the escalation loop: suppressions that ended, the levels that are due (and their repeats), the SLA
   * targets missed, resolved alerts closed after the setting's hours, and once an hour the retention. `ids`: only these.
   * Returns how many escalations it fired.
   */
  async escalateDue(now = Date.now(), { ids = null } = {}) {
    await this.load();
    const closeMs = alertSetting("closeHours", 24) * H;
    let changed = false;
    const due = [];
    for (const a of this.#list) {
      if (ids && !ids.includes(a.id)) continue;
      if (a.status === "suppressed" && a.suppressedUntil && ms(a.suppressedUntil) <= now) {
        this.#unsuppress(a, now);
        changed = true;
      }
      if (a.status === "resolved" && ms(a.resolvedAt) + closeMs <= now) {
        Object.assign(a, { status: "closed", closedAt: iso(now) });
        changed = true;
      }
      if (["open", "acknowledged", "escalated"].includes(a.status) && this.#markBreaches(a, now)) changed = true;
      if (this.#due(a, now)) due.push(a);
    }
    if (now - this.#prunedAt > H) {
      this.#prunedAt = now;
      const before = this.#list.length;
      this.#prune(now);
      if (this.#list.length !== before) changed = true;
    }
    if (changed) this.#changed();
    await Promise.all(due.slice(0, 50).map((a) => this.#fire(a, now).catch((error) => console.warn(`[noc alerts] ${a.id}: the escalation failed: ${error.message}`))));
    return due.length;
  }
}

export const alertCentre = new AlertCentre();
