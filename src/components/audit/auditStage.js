/**
 * Opening Audit & logs with filters already set, from another page (a report's row, Who did what): the page that links
 * stages the section and filters, then navigates to "audit"; Audit & logs takes them once as it opens. Times are ISO
 * (UTC); the log turns them into its own "From – to" in the organisation's time zone.
 *
 * stageAuditFilters({ section: "all" | a category's ID, filters: { fromIso, toIso, outcomes, severity, actor, q,
 *   correlationId, actorKinds, sources, target, ip, action, exact } }); `exact` lists the fields matched whole (actor, action,
 * target, ip, severity), so a row opens exactly its own entries.
 */

const KEY = "aud.stage";
const MAX_AGE_MS = 60_000;
let staged = null;

export function stageAuditFilters(stage) {
  staged = { at: Date.now(), section: stage?.section || "all", filters: { ...(stage?.filters ?? {}) } };
  try {
    sessionStorage.setItem(KEY, JSON.stringify(staged));
  } catch {
    // Private windows without storage keep it in memory only.
  }
}

/** The staged section and filters, once ({ section, filters }), or null; a minute later they are forgotten. */
export function takeStagedAuditFilters() {
  let s = staged;
  try {
    if (!s) s = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
    sessionStorage.removeItem(KEY);
  } catch {
    // Nothing staged in storage.
  }
  staged = null;
  if (!s || typeof s !== "object" || Date.now() - Number(s.at) > MAX_AGE_MS) return null;
  return { section: typeof s.section === "string" ? s.section : "all", filters: s.filters && typeof s.filters === "object" ? s.filters : {} };
}
