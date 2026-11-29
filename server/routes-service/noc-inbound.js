// Monitoring tools send their alerts here: POST /api/public/alerts/<source ID> (server/noc/alert-sources.js), mounted
// before the browser's origin guard and Access management because a tool has no browser and no sign-in. It proves
// itself with the integration's token: the X-Alert-Token header, Authorization: Bearer, or ?token= for a tool that can
// only set a URL. The body is the tool's own JSON (256 KB at most), each integration takes 600 calls a minute, and every
// call is counted in the integration's figures. Answers: 202 { accepted, alerts }, 400 (not JSON, or not the tool's
// format), 401 (token), 404 (unknown or switched-off integration), 413 (too large), 429 (too many). Refusals are in the
// audit log (security): 401 and 429 through the request log, with the integration named; the others recorded here.
import express from "express";
import { auditLog } from "../audit-log.js";
import { alertSources, SOURCE_ID } from "../noc/alert-sources.js";

export const PATH = "/api/public/alerts/:sourceId";
export const PER_MINUTE = 600;
const LIMIT = "256kb";
// Calls for integrations that don't exist, from one address: refused with 429 beyond this (a scan).
const UNKNOWN_PER_MINUTE = 120;
// Refusals recorded one by one per address and minute; the rest are counted in the next entry.
const AUDITS_PER_MINUTE = 10;

const windows = new Map();
const unknown = new Map();
const audits = new Map();

/** Counts a call in a one-minute window: false once `limit` is passed. */
function allow(map, key, limit, now = Date.now()) {
  const minute = Math.floor(now / 60_000);
  const w = map.get(key);
  if (!w || w.minute !== minute) {
    map.set(key, { minute, n: 1 });
    if (map.size > 5_000) for (const [k, v] of map) if (v.minute < minute) map.delete(k);
    return true;
  }
  w.n += 1;
  return w.n <= limit;
}
const secondsLeft = (now = Date.now()) => 60 - Math.floor((now % 60_000) / 1000);

/** The token a tool sent: the X-Alert-Token header, a Bearer token, or ?token=. */
export function tokenOf(req) {
  const header = req.get("x-alert-token");
  if (header) return header.trim();
  const auth = req.get("authorization") ?? "";
  const bearer = /^Bearer\s+(.+)$/i.exec(auth);
  if (bearer) return bearer[1].trim();
  const query = req.query?.token;
  return typeof query === "string" ? query.trim() : null;
}

/** A refusal in the audit log (a few per address and minute, then one entry that counts the rest). */
function refused(req, ip, { action, target, detail, severity = "medium" }) {
  const minute = Math.floor(Date.now() / 60_000);
  const key = ip ?? "unknown";
  const state = audits.get(key);
  if (!state || state.minute !== minute) {
    if (state?.suppressed) auditLog.record({ category: "security", outcome: "denied", severity: "medium", action: "More refused alert calls", actor: { kind: "anonymous", name: "A caller" }, target: "Monitoring integrations (public endpoint)", detail: `${state.suppressed} more calls from ${key} were refused in the minute before`, source: "noc-inbound" });
    audits.set(key, { minute, n: 1, suppressed: 0 });
    if (audits.size > 5_000) for (const [k, v] of audits) if (v.minute < minute) audits.delete(k);
  } else if (++state.n > AUDITS_PER_MINUTE) {
    state.suppressed += 1;
    return;
  }
  auditLog.record({ category: "security", outcome: "denied", severity, action, actor: req.auditActor ?? { kind: "anonymous", name: "A caller" }, target, detail: `${detail} · POST ${req.path} from ${key}`, source: "noc-inbound" });
}

export default function register(app, { visitorIp = (req) => req.ip ?? null } = {}) {
  const parse = express.json({ limit: LIMIT, type: () => true });

  // Before the body is read: the integration, the rate and the token.
  const gate = async (req, res, next) => {
    try {
      await alertSources.load();
      const id = String(req.params.sourceId ?? "").toUpperCase();
      const ip = visitorIp(req);
      const source = SOURCE_ID.test(id) ? alertSources.find(id) : null;
      if (!source || source.enabled === false) {
        if (!allow(unknown, ip ?? "unknown", UNKNOWN_PER_MINUTE)) {
          res.set("Retry-After", String(secondsLeft()));
          res.locals.auditDenied = { reason: "too many calls for monitoring integrations that don't exist", action: "Alerts sent to the NOC" };
          return res.status(429).json({ error: "Too many requests" });
        }
        refused(req, ip, { action: source ? "Refused alerts for a switched-off monitoring integration" : "Refused alerts for a monitoring integration that doesn't exist", target: source ? `${source.name} (${source.id})` : `Monitoring integration ${String(req.params.sourceId ?? "").slice(0, 40)}`, detail: source ? "The integration is switched off (NOC › Monitoring integrations)" : "No integration has this ID" });
        if (source) alertSources.count(source, "rejected", { error: "Switched off" });
        return res.status(404).json({ error: "No such monitoring integration" });
      }
      req.alertSource = source;
      req.auditActor = { kind: "service", name: `Monitoring tool · ${source.name}`, id: source.id };
      if (!allow(windows, source.id, PER_MINUTE)) {
        alertSources.count(source, "rejected", { error: `More than ${PER_MINUTE} calls a minute` });
        res.set("Retry-After", String(secondsLeft()));
        res.locals.auditDenied = { reason: `more than ${PER_MINUTE} calls a minute`, action: `Alerts from ${source.name} (${source.id})` };
        return res.status(429).json({ error: `Too many requests: at most ${PER_MINUTE} a minute for this integration` });
      }
      const token = tokenOf(req);
      if (!alertSources.verify(source, token)) {
        alertSources.count(source, "rejected", { error: token ? "Wrong token" : "No token" });
        res.set("WWW-Authenticate", 'Bearer realm="alerts"');
        res.locals.auditDenied = { reason: token ? "the integration's token is wrong" : "no token was sent", action: `Alerts from ${source.name} (${source.id})` };
        return res.status(401).json({ error: "The token is missing or wrong: send it in the X-Alert-Token header, as Authorization: Bearer <token>, or as ?token=" });
      }
      next();
    } catch (error) {
      next(error);
    }
  };

  // The body could not be read: too large, not JSON or in an unknown encoding.
  const unreadable = (error, req, res, next) => {
    const source = req.alertSource;
    if (!source) return next(error);
    const [status, message] = error.type === "entity.too.large" ? [413, "Too large: an alert payload can be up to 256 KB"] : error.type === "entity.parse.failed" ? [400, "The body is not valid JSON"] : ["encoding.unsupported", "charset.unsupported"].includes(error.type) ? [415, "Send the body as UTF-8 JSON"] : [400, "The body could not be read"];
    alertSources.count(source, "rejected", { error: message });
    refused(req, visitorIp(req), { action: status === 413 ? "Refused an alert payload that is too large" : "Refused an alert payload that could not be read", target: `${source.name} (${source.id})`, detail: message, severity: "low" });
    res.status(status).json({ error: message });
  };

  const receive = async (req, res) => {
    const source = req.alertSource;
    try {
      const out = await alertSources.ingest(source, req.body);
      alertSources.count(source, "accepted", { alerts: out.alerts.length });
      res.status(202).json({ accepted: out.accepted, alerts: out.alerts, created: out.created, repeated: out.repeated, resolved: out.resolved });
    } catch (error) {
      if (!error.status || error.status >= 500) {
        alertSources.count(source, "rejected", { error: "The alert centre could not take it" });
        throw error;
      }
      alertSources.count(source, "rejected", { error: error.message });
      refused(req, visitorIp(req), { action: "Refused an alert payload not in the tool's format", target: `${source.name} (${source.id})`, detail: String(error.message).slice(0, 300), severity: "low" });
      res.status(error.status).json({ error: error.message });
    }
  };

  app.post(PATH, gate, parse, unreadable, receive);
}
