import { apiRequest } from "../../api.js";

/**
 * Integration Hub › Events and › Outbound webhooks: the platform's events and the subscriptions outside systems have to
 * them (server/routes/platform-events.js).
 */

const WEBHOOKS = "/api/integrations/webhooks";
const send = (method, body) => ({ method, body: JSON.stringify(body ?? {}) });
const qs = (params = {}) => new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== "")).toString();
const id = (value) => encodeURIComponent(value);

export const eventsApi = {
  catalog: () => apiRequest("/api/platform-events/catalog"),
  recent: ({ types = null, correlationId = null, since = null, limit = 200 } = {}) => apiRequest(`/api/platform-events?${qs({ types: Array.isArray(types) ? types.join(",") : types, correlationId, since, limit })}`),
  event: (eventId) => apiRequest(`/api/platform-events/${id(eventId)}`),
  webhooks: () => apiRequest(WEBHOOKS),
  deliveries: (webhookId) => apiRequest(`${WEBHOOKS}/${id(webhookId)}/deliveries`),
  schema: (types, format = "power-automate") => apiRequest(`${WEBHOOKS}/schema?${qs({ types: types.join(","), format })}`),
  createWebhook: (input) => apiRequest(WEBHOOKS, send("POST", input)),
  updateWebhook: (webhookId, input) => apiRequest(`${WEBHOOKS}/${id(webhookId)}`, send("PUT", input)),
  deleteWebhook: (webhookId) => apiRequest(`${WEBHOOKS}/${id(webhookId)}`, { method: "DELETE" }),
  testWebhook: (webhookId) => apiRequest(`${WEBHOOKS}/${id(webhookId)}/test`, send("POST")),
  rotateWebhook: (webhookId) => apiRequest(`${WEBHOOKS}/${id(webhookId)}/rotate`, send("POST")),
  resumeWebhook: (webhookId) => apiRequest(`${WEBHOOKS}/${id(webhookId)}/resume`, send("POST")),
};

/** The Integration Hub's sections for the two pages: navigate("integrations", HUB_SECTIONS.webhooks). */
export const HUB_SECTIONS = { events: "events", webhooks: "outbound" };

/**
 * What one page hands the next as it opens it: { webhook: { events } } opens a new subscription to those types,
 * { process: { trigger } } is the event a new process should start on. Each is read once.
 */
let handoff = {};
export const eventsHandoff = {
  set(value) {
    handoff = { ...handoff, ...value };
  },
  take(key) {
    const value = handoff[key] ?? null;
    delete handoff[key];
    return value;
  },
};

export const OPERATOR_LABELS = { equals: "is", not_equals: "is not", contains: "contains", not_contains: "does not contain", greater: "is more than", less: "is less than", is_empty: "is empty", not_empty: "is not empty", in: "is one of (comma-separated)" };
export const VALUELESS = new Set(["is_empty", "not_empty"]);

/** The envelope's own fields a condition can check, besides the chosen types' data fields. */
export const ENVELOPE_FIELDS = [
  { key: "correlationId", label: "Mission ID (correlation ID)" },
  { key: "subject.id", label: "What it is about: its ID" },
  { key: "subject.name", label: "What it is about: its name" },
  { key: "actor.kind", label: "Done by: person, agent or system" },
  { key: "actor.name", label: "Done by: their name" },
  { key: "source", label: "Module it comes from" },
];

const typeMatches = (pattern, type) => pattern === "*" || pattern === type || (pattern.endsWith(".*") && type.startsWith(pattern.slice(0, -1)));
/** The catalog's types that some types or patterns ("mission.*", "*") cover. */
export const typesCovered = (catalog, patterns) => catalog.filter((t) => patterns.some((p) => typeMatches(p, t.type)));

export const MISSION_ID = /^WF-[0-9A-F]{6}$/;

/** A time of day as the console shows it (Doha), with seconds. */
export const clockOf = (iso) => (iso ? new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Asia/Qatar" }) : "");

/** "just now", "4 min ago", "3 h ago", or the date. */
export function sinceOf(iso) {
  if (!iso) return "";
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours} h ago` : new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Qatar" });
}
