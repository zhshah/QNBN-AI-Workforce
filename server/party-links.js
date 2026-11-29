// A party's update link (/api/public/party/<token>): a customer, partner or supplier answers what a case asks of them
// without signing in. The token is 32 random bytes (base64url), given out once and never kept: only its SHA-256 is
// stored, with the one party of the one case it is for, until it expires or is revoked (server/cases.js keeps them).
import { createHash, randomBytes } from "node:crypto";

// What a token looks like in a path: base64url, long enough that nothing shorter is ever looked up.
export const TOKEN = /^[A-Za-z0-9_-]{20,128}$/;
const DAY = 86_400_000;

export const newToken = () => randomBytes(32).toString("base64url");
export const hashToken = (token) => createHash("sha256").update(String(token)).digest("hex");

/**
 * A new link for one party of one case: { token (shown once), record (what is kept: its hash, the case, the party, the
 * commitment it was made for when one, and when it expires) }.
 */
export function issueLink({ caseId, partyId, commitmentId = null, days = 14, by = null, now = Date.now() }) {
  const token = newToken();
  return {
    token,
    record: { hash: hashToken(token), caseId, partyId, commitmentId, createdAt: new Date(now).toISOString(), expiresAt: new Date(now + days * DAY).toISOString(), revokedAt: null, createdBy: by, lastUsedAt: null, uses: 0 },
  };
}

/** The kept record a token proves, and whether it still works: { record, state: "ok" | "expired" | "revoked" }, or null. */
export function findLink(records, token, now = Date.now()) {
  if (!TOKEN.test(String(token ?? ""))) return null;
  const hash = hashToken(token);
  const record = records.find((r) => r.hash === hash);
  if (!record) return null;
  return { record, state: record.revokedAt ? "revoked" : Date.parse(record.expiresAt) <= now ? "expired" : "ok" };
}

/** The links of a party that still work. */
export const liveLinks = (records, caseId, partyId, now = Date.now()) => records.filter((r) => r.caseId === caseId && r.partyId === partyId && !r.revokedAt && Date.parse(r.expiresAt) > now);
