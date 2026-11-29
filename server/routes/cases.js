import { access, addRules } from "../access.js";
import { cases } from "../cases.js";

/**
 * Cases (server/cases.js): every business job the AI workforce runs end to end with customers, partners, suppliers and
 * the organisation's people. Anyone who follows the operations reads them; opening a case and adding its parties needs
 * Start missions; asking a party for something, chasing them and sharing their update link sends messages (Send
 * messages); changing, verifying, closing and recording an answer by hand is managing the work (Retry and cancel
 * missions). A party's own update link (/api/public/party/<token>) proves itself: server/routes-service/party.js.
 */

// Any id-like segment: the handlers answer 404 for an unknown case, party or commitment (and the startup coverage check,
// access.measure, tries each route with sample ids of its own).
const CASE = "[A-Za-z0-9-]+";
const PARTY = CASE;
const COMMITMENT = CASE;
const path = (rest = "") => new RegExp(`^/api/cases/${CASE}${rest}$`);

addRules({
  changing: [
    ["POST", /^\/api\/cases$/, "missions.start", "Cases: open a case"],
    ["PATCH", path(), "missions.manage", "Cases: change a case (title, priority, due time, owner), resolve, cancel or reopen it"],
    ["POST", path("/parties"), "missions.start", "Cases: add a customer, partner, supplier or colleague to a case"],
    ["PATCH", path(`/parties/${PARTY}`), "missions.start", "Cases: change a party's details"],
    ["POST", path("/commitments"), "messages.send", "Cases: ask a party for something (the request goes out with its reference)"],
    ["POST", path(`/commitments/${COMMITMENT}/chase`), "messages.send", "Cases: chase a party now"],
    ["POST", path(`/commitments/${COMMITMENT}/update`), "missions.manage", "Cases: record a party's answer by hand (taken by phone or in person)"],
    ["POST", path("/notes"), "view.operations", "Cases: add a note"],
    ["POST", path("/verify"), "missions.manage", "Cases: tick a verification check"],
    ["POST", path("/close"), "missions.manage", "Cases: close a case (every check done, or a reason)"],
    ["POST", path("/summary"), "view.operations", "Cases: have the AI write the summary for leaders"],
    ["POST DELETE", path(`/parties/${PARTY}/link`), "messages.send", "Cases: make a party's update link to share, or stop their links"],
    ["POST", /^\/api\/public\/party\/[A-Za-z0-9_-]+$/, null, "A customer, partner or supplier answers through their update link (proved by its token)"],
  ],
  reads: [[/^\/api\/cases(\/.*)?$/, "view.operations", "Cases: every case with its parties, what each owes and the performance"]],
});

export default async function register(app, { adminRoute, errorRoute, broadcast }) {
  await cases.load();
  cases.start();
  // Every console re-reads the cases (with its own permissions) at most once a second while they change.
  let pending = null;
  cases.on("change", () => {
    if (pending) return;
    pending = setTimeout(() => {
      pending = null;
      broadcast({ type: "cases.updated" });
    }, 1_000);
    pending.unref?.();
  });

  const me = (req) => req.identity ?? access.identity(req);
  const noStore = (handler) => (req, res, next) => {
    res.set("Cache-Control", "no-store");
    return handler(req, res, next);
  };

  app.get("/api/cases", noStore(errorRoute((req) => cases.list(req.query ?? {}, me(req)))));
  app.get("/api/cases/performance", noStore(errorRoute((req) => cases.performance({ range: req.query?.range }))));
  app.get("/api/cases/:caseId", noStore(errorRoute((req) => ({ case: cases.get(req.params.caseId) }))));

  app.post("/api/cases", adminRoute(async (req, identity) => ({ case: await cases.create(req.body ?? {}, identity) })));
  app.patch("/api/cases/:caseId", adminRoute(async (req, identity) => ({ case: await cases.patch(req.params.caseId, req.body ?? {}, identity) })));
  app.post("/api/cases/:caseId/parties", adminRoute(async (req, identity) => ({ case: await cases.addParty(req.params.caseId, req.body ?? {}, identity) })));
  app.patch("/api/cases/:caseId/parties/:partyId", adminRoute(async (req, identity) => ({ case: await cases.patchParty(req.params.caseId, req.params.partyId, req.body ?? {}, identity) })));
  app.post("/api/cases/:caseId/commitments", adminRoute(async (req, identity) => ({ case: await cases.request(req.params.caseId, req.body ?? {}, identity) })));
  app.post("/api/cases/:caseId/commitments/:commitmentId/chase", adminRoute(async (req, identity) => ({ case: await cases.chase(req.params.caseId, req.params.commitmentId, identity) })));
  app.post("/api/cases/:caseId/commitments/:commitmentId/update", adminRoute(async (req, identity) => ({ case: await cases.update(req.params.caseId, req.params.commitmentId, req.body ?? {}, identity) })));
  app.post("/api/cases/:caseId/notes", adminRoute(async (req, identity) => ({ case: await cases.note(req.params.caseId, req.body ?? {}, identity) })));
  app.post("/api/cases/:caseId/verify", adminRoute(async (req, identity) => ({ case: await cases.verify(req.params.caseId, req.body ?? {}, identity) })));
  app.post("/api/cases/:caseId/close", adminRoute(async (req, identity) => ({ case: await cases.close(req.params.caseId, req.body ?? {}, identity) })));
  app.post("/api/cases/:caseId/summary", adminRoute(async (req) => ({ case: await cases.summarize(req.params.caseId) })));
  app.post("/api/cases/:caseId/parties/:partyId/link", adminRoute((req, identity) => cases.link(req.params.caseId, req.params.partyId, identity)));
  app.delete("/api/cases/:caseId/parties/:partyId/link", adminRoute(async (req, identity) => ({ case: await cases.revokeLinks(req.params.caseId, req.params.partyId, identity) })));
}
