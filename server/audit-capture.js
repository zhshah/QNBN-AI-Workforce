import { randomBytes } from "node:crypto";
import { auditContext, auditLog, auditSettings } from "./audit-log.js";

/**
 * What reaches the audit log without each feature having to say so:
 * - every changing call to the API (with its result), every refused request (not signed in, a missing permission, a
 *   request from another site, a locked or rate-limited one), every server error, and the reads Admin › Audit & logging
 *   asks for (exports, downloads and call recordings by default; every read when chosen);
 * - the platform's events (missions, approvals, messages in, calls, guardrails, alarms and incidents, orders, signals,
 *   platform actions, process saves, webhooks), from the event bus.
 * Requests run inside an audit context, so whatever a feature records during a request carries who made it and from where.
 */

const CHANGING = new Set(["POST", "PUT", "PATCH", "DELETE"]);
// Calls other services make with their own proof (ACS's call events, Infobip's, the Bot Framework's activities): what
// they carry is logged where it is understood (calls, messages, Teams); only a refusal of one is logged here.
const SERVICE_CALLBACK = /^\/api\/(acs\/callbacks|whatsapp\/infobip|sms\/infobip|teams\/messages)(\/|$)/i;
// Routes that record their own, better-worded entry.
const SELF_RECORDED = /^\/api\/(audit\/(view|export|verify|purge)|access\/signing-out)$/i;
/**
 * Routes that record their own entry once they succeed: saved searches' changes, and a report run, exported, emailed or
 * scheduled. A refused or failed attempt is still logged here; reading the list of scheduled reports records nothing itself.
 */
function recordsItself(method, path) {
  if (/^\/api\/audit\/searches(\/[^/]+)?$/i.test(path) || /^\/api\/reports\/schedules(\/[^/]+(\/run)?)?$/i.test(path)) return CHANGING.has(method);
  return /^\/api\/reports\/[^/]+(\/(export|send))?$/i.test(path);
}
// Reads worth logging even by default: data leaving the platform, or personal data opened.
const SENSITIVE_READS = [
  [/^\/api\/recordings\//i, "Opened a call recording"],
  [/\/(export|exports)(\/|$|\.)/i, "Exported data"],
  [/\.(csv|xlsx|pdf)$/i, "Downloaded a file"],
  [/\/download(\/|$)/i, "Downloaded a file"],
  [/\/print(\/|$)/i, "Printed a report"],
];
const APIS = /^\/(api|tmf-api|mcp|a2a)(\/|$)/i;
const DENIED = { 401: "not signed in", 403: "refused", 423: "locked", 429: "too many requests" };
const PER_IP_MINUTE = 20;

// Addresses that carry a secret: a party's update link is its own token, so the log keeps the route, never the token.
const SECRET_SEGMENTS = [[/^(\/api\/public\/party\/)[^/?#]+/i, "$1[link]"]];
/** A path as the log keeps it: secret segments replaced. */
export const shownPath = (p) => SECRET_SEGMENTS.reduce((s, [pattern, to]) => s.replace(pattern, to), String(p ?? ""));
/** A URL as the log keeps it: secret segments and the values of token-like query parameters replaced. */
export const shownUrl = (u) => shownPath(u).replace(/([?&](?:token|access_token|key|code|sig|signature|secret)=)[^&#]*/gi, "$1[redacted]");

const clientIp = (req) =>
  String(req.headers["x-forwarded-for"] ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .at(-1) ||
  req.socket?.remoteAddress ||
  null;

/** "Edge on Windows" from a user agent: enough to recognise a browser, no fingerprinting. */
export function browserOf(ua = "") {
  const text = String(ua);
  const browser = /Edg\//.test(text) ? "Edge" : /OPR\//.test(text) ? "Opera" : /Chrome\//.test(text) ? "Chrome" : /Firefox\//.test(text) ? "Firefox" : /Safari\//.test(text) ? "Safari" : /Teams\//i.test(text) ? "Microsoft Teams" : text ? "a client" : "an unknown client";
  const system = /Windows/.test(text) ? "Windows" : /iPhone|iPad/.test(text) ? "iOS" : /Android/.test(text) ? "Android" : /Mac OS X/.test(text) ? "macOS" : /Linux/.test(text) ? "Linux" : null;
  return system ? `${browser} on ${system}` : browser;
}

// Refusals from one address: the first few each minute one by one, then how many more there were.
const floods = new Map();
function floodGuard(ip) {
  const minute = Math.floor(Date.now() / 60_000);
  const key = ip ?? "unknown";
  const state = floods.get(key);
  if (!state || state.minute !== minute) {
    if (state?.suppressed) auditLog.record({ category: "security", action: "More refused requests", outcome: "denied", severity: state.suppressed > 200 ? "high" : "medium", detail: `${state.suppressed} more requests from ${key} were refused in the minute before; they are counted here, not one by one`, source: "api", request: { ip: key } });
    floods.set(key, { minute, n: 1, suppressed: 0 });
    if (floods.size > 5_000) for (const [k, v] of floods) if (v.minute < minute) floods.delete(k);
    return true;
  }
  if (++state.n <= PER_IP_MINUTE) return true;
  state.suppressed += 1;
  return false;
}

/**
 * Express middleware (mounted first): runs the request in an audit context, and once the answer is sent records what the
 * request did. `resolveIdentity(req)` names who it acts as; `ruleFor(method, path, req)` the change it is (server/access.js).
 */
export function auditRequests({ resolveIdentity, ruleFor }) {
  return (req, res, next) => {
    const started = process.hrtime.bigint();
    const path = req.path;
    const context = {
      requestId: String(req.get("x-request-id") ?? "").slice(0, 60) || randomBytes(6).toString("hex"),
      ip: clientIp(req),
      userAgent: req.get("user-agent") ?? null,
      method: APIS.test(path) ? req.method : null,
      path: APIS.test(path) ? shownPath(path) : null,
      actor: () => req.auditActor ?? req.identity ?? safeIdentity(resolveIdentity, req),
    };
    res.on("finish", () => {
      try {
        onFinish(req, res, context, Number(process.hrtime.bigint() - started) / 1e6, { resolveIdentity, ruleFor });
      } catch (error) {
        console.error("[audit] a request could not be recorded:", error.message);
      }
    });
    auditContext.run(context, next);
  };
}

function safeIdentity(resolveIdentity, req) {
  try {
    return resolveIdentity(req);
  } catch {
    return null;
  }
}

function onFinish(req, res, context, ms, { resolveIdentity, ruleFor }) {
  const path = req.path;
  if (!APIS.test(path)) return;
  const status = res.statusCode;
  const method = req.method;
  const shown = shownPath(path);
  const request = { method, path: shown, status, ms, ip: context.ip, userAgent: context.userAgent };
  const actor = req.auditActor ?? req.identity ?? safeIdentity(resolveIdentity, req);
  const denied = res.locals?.auditDenied ?? null;
  // A refusal: not signed in, a missing permission, a request from another site, locked, too many.
  if (DENIED[status]) {
    if (!floodGuard(context.ip)) return;
    const why = denied?.reason ?? DENIED[status];
    const what = denied?.action ?? (CHANGING.has(method) ? safeLabel(ruleFor, method, path, req) : null) ?? `${method} ${shown}`;
    const reason = denied?.reason;
    const action =
      status === 401
        ? reason === "signin"
          ? "Refused: not signed in"
          : "Refused: missing or invalid credentials"
        : status === 429
          ? "Refused: too many requests"
          : status === 423
            ? "Refused: locked"
            : reason === "origin"
              ? "Refused: a request from another site"
              : reason === "host"
                ? "Refused: a request for another host name"
                : reason === "limit"
                  ? "Refused: above the approval limit"
                  : reason === "norole"
                    ? "Refused: no role in this app"
                    : reason === "signin"
                      ? "Refused: not signed in"
                      : reason === "missing"
                        ? "Refused: permission missing"
                        : "Refused";
    auditLog.record({
      category: "security",
      action,
      outcome: "denied",
      severity: status === 401 || status === 429 ? "low" : "medium",
      actor,
      target: what,
      detail: [denied?.permissionLabel ? `needs “${denied.permissionLabel}”` : null, why !== DENIED[status] ? why : null, `${method} ${shown} → ${status}`].filter(Boolean).join(" · "),
      source: "api",
      request,
      data: denied?.permission ? { permission: denied.permission } : null,
    });
    return;
  }
  if (SELF_RECORDED.test(path) || (status < 400 && recordsItself(method, path))) return;
  if (status >= 500) {
    auditLog.record({ category: "system", action: "Server error", outcome: "failure", severity: "medium", actor, target: (CHANGING.has(method) ? safeLabel(ruleFor, method, path, req) : null) ?? `${method} ${shown}`, detail: `${method} ${shown} → ${status} after ${Math.round(ms)} ms`, source: "api", request });
    return;
  }
  if (CHANGING.has(method)) {
    if (SERVICE_CALLBACK.test(path)) return;
    const label = safeLabel(ruleFor, method, path, req);
    const external = /^\/(mcp|a2a|tmf-api)(\/|$)/i.test(path) || /^\/api\/signals\//i.test(path);
    auditLog.record({
      category: external ? "integration" : "activity",
      action: label ?? `${method} ${shown}`,
      outcome: status >= 400 ? "failure" : "success",
      severity: status >= 400 ? "low" : "info",
      actor,
      target: shown,
      detail: `${method} ${shown} → ${status}${status >= 400 ? " (not done)" : ""} in ${Math.round(ms)} ms`,
      source: "api",
      request,
    });
    return;
  }
  if (method !== "GET" || status >= 400) return;
  const url = shownUrl(req.originalUrl ?? path);
  const sensitive = SENSITIVE_READS.find(([pattern]) => pattern.test(path)) ?? (/[?&]format=(csv|xlsx|pdf)\b/i.test(url) ? [null, "Exported data"] : null);
  let mode = "sensitive";
  try {
    mode = auditSettings.value("reads");
  } catch {
    mode = "sensitive";
  }
  if (sensitive) {
    auditLog.record({ category: "data", action: sensitive[1], actor, target: shown, detail: `GET ${url.slice(0, 240)} → ${status}`, source: "api", request });
  } else if (mode === "all" && /^\/api\//i.test(path)) {
    auditLog.record({ category: "activity", action: "Read", actor, target: shown, detail: `GET ${url.slice(0, 240)} → ${status}`, source: "api", request });
  }
}

function safeLabel(ruleFor, method, path, req) {
  try {
    const label = ruleFor(method, path, req)?.label;
    return label && label !== "Platform administration" ? label : null;
  } catch {
    return null;
  }
}

// ---------- the event bus: missions, approvals, messages, calls, guardrails, NOC, integrations ----------

const EVENT_CATEGORY = [
  [/^mission\./, "agent"],
  [/^action\./, "agent"],
  [/^agent\./, "agent"],
  [/^approval\./, "approval"],
  [/^decision\./, "approval"],
  [/^humanloop\./, "approval"],
  [/^(email|sms|whatsapp)\.received$/, "communication"],
  [/^(message|call|teams)\./, "communication"],
  [/^guardrail\./, "security"],
  [/^(alarm|incident|alert|noc|prediction)\./, "noc"],
  [/^(order|signal|webhook|integration)\./, "integration"],
  [/^(case|party)\./, "case"],
  [/^process\./, "admin"],
  [/^platform\./, "system"],
];
// Already in the audit log from where they happen (server/access.js audit).
const SKIP_EVENTS = new Set(["access.changed"]);

function eventOutcome(event) {
  const d = event.data ?? {};
  const type = event.type;
  if (type === "approval.decided") return d.decision === "approved" ? "success" : d.decision === "expired" ? "failure" : "info";
  if (type === "action.failed") return ["blocked", "forbidden"].includes(d.status) ? "denied" : d.status === "needs_approval" ? "info" : "failure";
  if (type === "guardrail.triggered") return /deny|block/i.test(String(d.effect ?? d.action ?? "")) ? "denied" : "info";
  if (/[.-](failed|paused)$/.test(type)) return "failure";
  if (/[.-](cancelled|waiting|requested|received|started|ready|raised|opened|updated|escalated|overdue|test)$/.test(type)) return "info";
  return "success";
}

// What an event's own severity means for its entry: a critical monitoring incident or NOC alert is a high one.
const EVENT_SEVERITY = { critical: "high", major: "medium", warning: "medium" };

function eventSeverity(event, outcome) {
  const d = event.data ?? {};
  if (event.type === "webhook.paused" || event.type === "incident.opened") return "high";
  if (/^(monitoring|alert|alarm)\./.test(event.type) && EVENT_SEVERITY[d.severity]) return EVENT_SEVERITY[d.severity];
  if (event.type === "guardrail.triggered" || outcome === "failure" || outcome === "denied" || /-overdue$/.test(event.type)) return "medium";
  return "info";
}

function eventActor(event) {
  const d = event.data ?? {};
  if (event.actor?.name) return { kind: event.actor.kind ?? "system", name: event.actor.name, id: event.actor.id ?? null };
  if (d.agentName) return { kind: "agent", name: d.agentName, id: d.agent ?? null };
  if (typeof d.by === "string" && d.by) return { kind: "person", name: d.by };
  if (d.name && /\.received$/.test(event.type)) return { kind: "external", name: d.name, upn: d.from ?? null };
  return { kind: "system", name: event.source || "Platform" };
}

/** An event of the bus as an audit entry (null for the ones logged where they happen). */
export function eventEntry(event, titleOf = () => null) {
  if (!event?.type || SKIP_EVENTS.has(event.type)) return null;
  const category = EVENT_CATEGORY.find(([pattern]) => pattern.test(event.type))?.[1] ?? "system";
  const outcome = eventOutcome(event);
  const d = event.data ?? {};
  return {
    category,
    action: titleOf(event.type) ?? event.type,
    outcome,
    severity: eventSeverity(event, outcome),
    actor: eventActor(event),
    target: event.subject?.name ?? d.title ?? d.name ?? d.subject ?? null,
    detail: event.summary ?? null,
    source: event.source ?? "events",
    correlationId: event.correlationId ?? null,
    data: { eventId: event.id, type: event.type, ...d },
  };
}

/** Records every event published on the bus (server/platform-events.js), in the order they happen. */
export function auditPlatformEvents(platformEvents) {
  const titleOf = (type) => platformEvents.type?.(type)?.title ?? null;
  const listener = (event) => {
    const entry = eventEntry(event, titleOf);
    if (entry) auditLog.record(entry);
  };
  platformEvents.on("event", listener);
  return () => platformEvents.off("event", listener);
}

/** A sign-in that just completed (Microsoft Entra ID sent the person back through /signed-in). */
export function recordSignIn(req, identity) {
  auditLog.record({ category: "signin", action: "Signed in", actor: identity, detail: `Microsoft Entra ID · ${browserOf(req.get("user-agent"))}${clientIp(req) ? ` from ${clientIp(req)}` : ""}`, source: "sign-in", request: { ip: clientIp(req), userAgent: req.get("user-agent") ?? null } });
}

/** A person signing out (the account menu's Sign out goes through /signing-out). */
export function recordSignOut(req, identity) {
  auditLog.record({ category: "signin", action: "Signed out", actor: identity, detail: `${browserOf(req.get("user-agent"))}${clientIp(req) ? ` from ${clientIp(req)}` : ""}`, source: "sign-in", request: { ip: clientIp(req), userAgent: req.get("user-agent") ?? null } });
}
