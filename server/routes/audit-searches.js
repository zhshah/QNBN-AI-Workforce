import { access, addRules } from "../access.js";
import { auditSearches, SEARCH_ID } from "../audit-searches.js";

/**
 * Audit & logs › Saved searches (server/audit-searches.js): everyone who reads the log (view.audit) keeps views of it
 * under a name, for themselves or shared with the other auditors. Its owner renames, shares or deletes a search, and a
 * Global Administrator a shared one too. Every change is audited.
 */

addRules({
  changing: [
    ["PUT DELETE", /^\/api\/audit\/searches\/[^/]+$/, "view.audit", "Audit & logs: rename, share or delete a saved search (its owner, or a Global Administrator for a shared one)"],
    ["POST", /^\/api\/audit\/searches$/, "view.audit", "Audit & logs: save a search of the log, for yourself or shared with auditors"],
  ],
  reads: [[/^\/api\/audit\/searches$/, "view.audit", "Audit & logs: your saved searches and the ones shared with auditors"]],
});

export default function register(app, { errorRoute }) {
  const who = (req) => req.identity ?? access.identity(req);
  const as = (identity) => ({ admin: access.effective(identity).all });
  const idOf = (req) => {
    const id = String(req.params.searchId ?? "");
    if (!SEARCH_ID.test(id)) throw Object.assign(new Error("That saved search is not found"), { status: 404 });
    return id;
  };
  const noStore = (_req, res, next) => (res.set("Cache-Control", "no-store"), next());

  app.get(
    "/api/audit/searches",
    noStore,
    errorRoute((req) => {
      const identity = who(req);
      return auditSearches.list(identity, as(identity));
    }),
  );
  app.post(
    "/api/audit/searches",
    noStore,
    errorRoute((req) => {
      const identity = who(req);
      return auditSearches.create(identity, req.body ?? {}, as(identity));
    }),
  );
  app.put(
    "/api/audit/searches/:searchId",
    noStore,
    errorRoute((req) => {
      const identity = who(req);
      return auditSearches.update(identity, idOf(req), req.body ?? {}, as(identity));
    }),
  );
  app.delete(
    "/api/audit/searches/:searchId",
    noStore,
    errorRoute((req) => {
      const identity = who(req);
      return auditSearches.remove(identity, idOf(req), as(identity));
    }),
  );
}
