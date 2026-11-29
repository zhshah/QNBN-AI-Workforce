// The Designer's V6 routes: a safe test run of a process (a simulation: nothing is sent, nobody is called, nothing is
// written) and the analytics of the designed processes and runbooks. server/index.js mounts the router after the
// Designer's JSON body parser (app.use(designerV6Routes)); POST /api/designer/testrun needs "Design processes"
// (designer.processes, a rule in server/access.js), and the analytics are read-only.
import { createRouter } from "./routing.js";
import { testRun } from "./designer-testrun.js";
import { processAnalytics, processDetail } from "./designer-analytics.js";

const ID = /^[\w-]{1,40}$/;
const text = (value, max = 60) => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null);

/** A JSON route whose errors with a status go back as { error } (with every problem found); anything else is a 500. */
const route = (handler) => async (req, res) => {
  try {
    res.json(await handler(req));
  } catch (error) {
    if (!error.status) throw error;
    res.status(error.status).json({ error: error.message, ...(error.errors ? { errors: error.errors } : {}) });
  }
};
const failure = (status, message) => Object.assign(new Error(message), { status });

const router = createRouter();

// A draft from the editor ({ scenario }) or a saved process ({ scenarioId }), with the record or guest it is about.
router.post(
  "/api/designer/testrun",
  route((req) => {
    const body = req.body ?? {};
    const scenario = body.scenario && typeof body.scenario === "object" && !Array.isArray(body.scenario) ? body.scenario : null;
    const scenarioId = text(body.scenarioId, 40);
    if (!scenario && !scenarioId) throw failure(400, "Open a process to test-run");
    if (!scenario && !ID.test(scenarioId)) throw failure(404, "That process is not saved");
    return testRun({ scenario, scenarioId: scenario ? null : scenarioId, recordId: text(body.recordId), guestId: text(body.guestId, 12), ai: body.ai !== false });
  }),
);

router.get(
  "/api/designer/analytics",
  route(() => processAnalytics()),
);

router.get(
  "/api/designer/analytics/:scenarioId",
  route((req) => {
    const detail = ID.test(req.params.scenarioId) ? processDetail(req.params.scenarioId) : null;
    if (!detail) throw failure(404, "No figures for that process yet");
    return detail;
  }),
);

export const designerV6Routes = router;
export default router;
