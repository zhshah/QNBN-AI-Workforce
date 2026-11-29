// What the platform's own sources raise in the NOC's Alert centre (server/noc/alert-centre.js): the network twin's
// incidents (a fibre cut, a degrading fibre, digging next to a cable, water in a closure, a site on batteries; resolved
// when the twin is back to normal), the runbook alarms (server/network-alarms.js: TMF642, connected systems' signals,
// SMS, WhatsApp, email and the console; the twin's own alarm is its incident's), and, when Admin › NOC & alerts says so,
// the platform's health incidents (server/system-health.js: an interruption opens an alert, its recovery resolves it).
// Each is deduplicated by its fingerprint like any alert.
import { createHash } from "node:crypto";
import { NETWORK } from "../network-twin.js";
import { settings } from "../settings.js";
import { alertCentre } from "./alert-centre.js";
import { alertSetting } from "./alert-settings.js";

const SITE = new Map(NETWORK.sites.map((s) => [s.id, s]));
const SEGMENT = new Map(NETWORK.segments.map((s) => [s.id, s]));
const CLOSURE = new Map(NETWORK.closures.map((c) => [c.id, c]));
// How the twin's faults rank, as its own alarms word them (CRITICAL ALARM, MAJOR ALERT, MINOR ALERT, WARNING).
export const TWIN_SEVERITY = { cut: "critical", power: "critical", dig: "major", water: "minor", degrade: "warning" };
const TWIN = { id: "network-twin", kind: "network-twin", name: "Network twin" };
const KNOWN = [...NETWORK.segments.map((s) => s.id), ...NETWORK.sites.map((s) => s.id), ...NETWORK.closures.map((c) => c.id)].sort((a, b) => b.length - a.length);

const clip = (text, max) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const short = (text) => createHash("sha1").update(String(text)).digest("hex").slice(0, 12);
const warn = (what) => (error) => console.warn(`[noc alerts] ${what}: ${error.message}`);

/** A place on the twin (a cable, a site, a splice closure) as an alert's resource. */
export function resourceOfTwin(target) {
  if (SITE.has(target)) return { name: SITE.get(target).name, type: "site", site: SITE.get(target).name, segment: null };
  if (CLOSURE.has(target)) return { name: target, type: "closure", site: null, segment: CLOSURE.get(target).segment };
  const s = SEGMENT.get(target);
  return s ? { name: s.id, type: "segment", site: SITE.get(s.from)?.name ?? null, segment: s.id } : { name: target ?? null, type: null, site: null, segment: null };
}

export const twinFingerprint = (incident) => `network-twin:${incident.target}:${incident.kind}`;

/** The major incident QNBN's records opened for a twin fault (a cut or a power failure), if any. */
function majorIncidentOf(records, incident) {
  try {
    return records?.incidents?.().find((i) => i.twinId === incident.id) ?? null;
  } catch {
    return null;
  }
}

/** A network twin "incident" event ({ type: opened | updated | resolved | reset, incident }) in the Alert centre. */
export function onTwinIncident({ type, incident } = {}, { records = null } = {}) {
  if (!alertSetting("bridgeTwin", true)) return null;
  if (type === "reset") return alertCentre.resolveWhere((a) => a.source.id === TWIN.id, { by: { kind: "source", name: TWIN.name }, code: "auto-cleared", note: "The network twin was reset: everything back to normal" });
  if (!incident?.target || !incident.kind) return null;
  const fingerprint = twinFingerprint(incident);
  const mi = majorIncidentOf(records, incident);
  if (type === "opened") {
    return alertCentre.raise({
      title: clip(incident.title, 200) || `${incident.label ?? incident.kind} on ${incident.target}`,
      severity: TWIN_SEVERITY[incident.kind] ?? "major",
      description: clip(incident.alarm, 2000),
      source: TWIN,
      resource: resourceOfTwin(incident.target),
      fingerprint,
      tags: ["network-twin", incident.kind],
      links: { incidentId: mi?.id ?? incident.id, twinIncidentId: incident.id, missionId: incident.missionId ?? null },
      incident: { id: mi?.id ?? incident.id, title: mi?.title ?? incident.title ?? null, status: "open" },
      details: { incident: incident.id, kind: incident.label ?? incident.kind, km: incident.km ?? null, permit: incident.permit ?? null, majorIncident: mi?.id ?? null },
      timelineText: `Raised by the network twin: ${incident.label ?? incident.kind} (${incident.id})${mi ? `, major incident ${mi.id}` : ""}`,
    }).alert;
  }
  const a = alertCentre.all().find((x) => x.fingerprint === fingerprint && x.links?.twinIncidentId === incident.id) ?? null;
  if (!a) return null;
  if (type === "updated") {
    const patch = { missionId: incident.missionId ?? null, ...(mi ? { incidentId: mi.id } : {}) };
    const text = incident.missionId && a.links?.missionId !== incident.missionId ? `Runbook${incident.runbook ? ` “${incident.runbook}”` : ""} started for the incident: mission ${incident.missionId}` : incident.runbookStatus && !incident.missionId ? clip(incident.runbookStatus, 300) : null;
    return alertCentre.link(a.id, patch, { text, actor: { kind: "source", name: TWIN.name }, incident: mi ? { id: mi.id, title: mi.title } : null });
  }
  if (type === "resolved") return alertCentre.resolveByFingerprint(fingerprint, { by: { kind: "source", name: TWIN.name }, code: "fixed", note: `The network twin shows ${incident.target} back to normal (${incident.id} resolved)` });
  return null;
}

/** The network object a runbook alarm names (a cable, a site or a splice closure), from TMF642's object or its words. */
function objectOf(alarm) {
  const declared = clip(alarm.meta?.alarmedObject, 60);
  if (declared) return declared;
  const text = String(alarm.text ?? "").toUpperCase();
  return KNOWN.find((id) => text.includes(id.toUpperCase())) ?? null;
}

/** A runbook alarm (server/network-alarms.js "alarm") in the Alert centre; the twin's own is its incident's alert. */
export function onRunbookAlarm(alarm) {
  if (!alertSetting("bridgeAlarms", true) || !alarm?.id || alarm.channel === "twin") return null;
  const meta = alarm.meta && typeof alarm.meta === "object" ? alarm.meta : {};
  const object = objectOf(alarm);
  const tmf = alarm.channel === "tmf";
  const words = String(alarm.text ?? "").replace(/^\W{0,3}(\[?[A-Z]{2,12}\]?\s*[:·|–-]?\s*)?(critical|major|minor|warning|alarm|alert|p[1-4]|sev(erity)?[ -]?[1-4])(\s+(alarm|alert))?\s*[:·|–-]?\s*/i, "");
  const check = tmf ? (meta.probableCause ?? meta.alarmType ?? short(meta.specificProblem ?? words)) : (alarm.scenarioId ?? short(words.replace(/\d+([.:]\d+)*/g, "#").toLowerCase()));
  const source = tmf ? { id: "network-alarms", kind: "tmf642", name: clip(`TMF642 · ${meta.sourceSystemId ?? alarm.from ?? "network management"}`, 80) } : { id: "network-alarms", kind: "network-alarms", name: clip(`Runbook alarms · ${alarm.channelLabel ?? alarm.channel}`, 80) };
  const resource = object ? resourceOfTwin(object) : { name: clip(alarm.from, 120) || null, type: null, site: null, segment: null };
  const ran = alarm.missionId ? ` · runbook “${alarm.scenarioName}” ${alarm.status === "joined" ? "joined" : "started"} (mission ${alarm.missionId})` : alarm.statusText ? ` · ${clip(alarm.statusText, 160)}` : "";
  return alertCentre.raise({
    title: clip(words, 200) || clip(alarm.text, 200) || "Monitoring alarm",
    severity: ["critical", "major", "minor", "warning"].includes(alarm.severity) ? alarm.severity : "major",
    description: clip(alarm.text, 2000),
    source,
    resource,
    fingerprint: `${tmf ? "tmf642" : "network-alarms"}:${object ?? "-"}:${String(check).toLowerCase()}`,
    tags: ["runbook-alarm", alarm.channel].filter(Boolean),
    links: { missionId: alarm.missionId ?? null },
    details: { alarm: alarm.id, channel: alarm.channelLabel ?? alarm.channel, from: alarm.from ?? null, runbook: alarm.scenarioName ?? null, status: alarm.status ?? null, externalAlarmId: meta.externalAlarmId ?? null },
    timelineText: `Raised by ${source.name} (${alarm.id})${ran}`,
  }).alert;
}

const platformFingerprint = (incident) => `platform:${incident.check}`;

/** A platform health incident (server/system-health.js "incident": open, escalate, recovery) in the Alert centre. */
export function onPlatformIncident({ incident, kind } = {}) {
  if (!alertSetting("bridgePlatform", false) || !incident?.check) return null;
  const source = { id: "platform", kind: "platform", name: "Platform health" };
  if (kind === "recovery") return alertCentre.resolveByFingerprint(platformFingerprint(incident), { by: { kind: "source", name: source.name }, code: "auto-cleared", note: clip(incident.recoveryDetail ?? "Working again", 300) });
  if (!["open", "escalate"].includes(kind)) return null;
  return alertCentre.raise({
    title: `${incident.service} ${incident.severity === "critical" ? "interrupted" : "degraded"}`,
    severity: incident.severity === "critical" ? "critical" : "warning",
    description: clip(incident.detail, 2000),
    source,
    resource: { name: clip(incident.service, 120), type: "app", site: null, segment: null },
    fingerprint: platformFingerprint(incident),
    tags: ["platform", String(incident.group ?? "").toLowerCase()].filter(Boolean),
    details: { incident: incident.id, check: incident.check, group: incident.group ?? null },
    timelineText: `Raised by the platform's health checks (${incident.id})`,
  }).alert;
}

/** Listens to the sources given (the tests pass their own emitters); returns the function that stops listening. */
export function connectBridges({ networkTwin = null, networkAlarms = null, systemHealth = null, records = null } = {}) {
  const off = [];
  const listen = (emitter, event, handler, what) => {
    if (!emitter?.on) return;
    const h = (payload) => {
      try {
        const out = handler(payload);
        if (out?.catch) out.catch(warn(what));
      } catch (error) {
        warn(what)(error);
      }
    };
    emitter.on(event, h);
    off.push(() => emitter.off(event, h));
  };
  listen(networkTwin, "incident", (change) => onTwinIncident(change, { records }), "a network twin incident");
  listen(networkAlarms, "alarm", onRunbookAlarm, "a runbook alarm");
  listen(systemHealth, "incident", onPlatformIncident, "a platform health incident");
  return () => off.splice(0).forEach((stop) => stop());
}

let stops = [];
let health = null;
let watching = false;

async function connectHealth() {
  if (health || !alertSetting("bridgePlatform", false)) return;
  health = "connecting";
  const mod = await import("../system-health.js").catch(() => null);
  if (!mod?.systemHealth) {
    health = null;
    return;
  }
  stops.push(connectBridges({ systemHealth: mod.systemHealth }));
  health = "connected";
}

/** At startup (the alerts service): the twin, the runbook alarms, and platform health once the setting is on. */
export async function startBridges() {
  if (stops.length) return;
  const [twin, alarms, records] = await Promise.all(["../network-twin.js", "../network-alarms.js", "../qnbn.js"].map((p) => import(p).catch(() => null)));
  stops.push(connectBridges({ networkTwin: twin?.networkTwin, networkAlarms: alarms?.networkAlarms, records: records?.qnbn }));
  await connectHealth();
  if (!watching) {
    watching = true;
    settings.on("change", ({ id }) => {
      if (id === "noc.alerts") connectHealth().catch(warn("platform health"));
    });
  }
}

export function stopBridges() {
  stops.splice(0).forEach((stop) => stop());
  health = null;
}
