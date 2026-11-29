import { apiRequest } from "../../api.js";

/**
 * Cases: every end-to-end job the AI workforce runs with customers, partners, suppliers and the organisation's people
 * (server/routes/cases.js). Reads need view.operations; each change names its own permission (see the routes).
 */

const qs = (params = {}) => new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== "" && v !== false)).toString();
const at = (id) => `/api/cases/${encodeURIComponent(id)}`;
const post = (path, body = {}) => apiRequest(path, { method: "POST", body: JSON.stringify(body) });

export const casesApi = {
  /** { cases: CaseLite[], counts: { open, waiting, atRisk, overdue, resolved7d, mine }, waitingOn: [{ org, name, role, open, overdue }] } */
  list: (params = {}) => {
    const query = qs(params);
    return apiRequest(`/api/cases${query ? `?${query}` : ""}`);
  },
  /** { case } */
  get: (id) => apiRequest(at(id)),
  create: (body) => post("/api/cases", body),
  update: (id, patch) => apiRequest(at(id), { method: "PATCH", body: JSON.stringify(patch) }),
  addParty: (id, party) => post(`${at(id)}/parties`, party),
  /** Asks a party for something: the request goes out with its reply code. */
  request: (id, { partyId, what, dueAt, channel }) => post(`${at(id)}/commitments`, { partyId, what, dueAt, channel, send: true }),
  chase: (id, commitmentId) => post(`${at(id)}/commitments/${encodeURIComponent(commitmentId)}/chase`),
  /** A reply taken by phone or in person, recorded by hand: { status, eta?, note? }. */
  recordReply: (id, commitmentId, body) => post(`${at(id)}/commitments/${encodeURIComponent(commitmentId)}/update`, body),
  note: (id, text) => post(`${at(id)}/notes`, { text }),
  verify: (id, { checkId, done, evidence }) => post(`${at(id)}/verify`, { checkId, done, evidence }),
  close: (id, { outcome, note, override }) => post(`${at(id)}/close`, { outcome, note, override }),
  summary: (id) => post(`${at(id)}/summary`),
  /** { url, expiresAt }: a page where the party answers without signing in. */
  partyLink: (id, partyId) => post(`${at(id)}/parties/${encodeURIComponent(partyId)}/link`),
  /** Stops every update link of a party: { case }. */
  revokeLinks: (id, partyId) => apiRequest(`${at(id)}/parties/${encodeURIComponent(partyId)}/link`, { method: "DELETE" }),
  /** { kpis, byParty, byKind, trend } for 7d, 30d or 90d. */
  performance: (range = "30d") => apiRequest(`/api/cases/performance?${qs({ range })}`),
};

// The organisation's time zone (Admin's setting), read once; Qatar's until it arrives.
let zone = "Asia/Qatar";
let zoneRead = null;
export const timeZone = () => zone;
export function loadTimeZone() {
  zoneRead ??= apiRequest("/api/config").then(
    (config) => {
      if (typeof config?.timeZone === "string" && config.timeZone) zone = config.timeZone;
      return zone;
    },
    () => zone,
  );
  return zoneRead;
}
