import { access, addRules, checkRole, PERMISSION } from "../access.js";
import { OPERATION } from "../agent-access.js";
import { industry } from "../industry.js";
import { AGENTS } from "../personas.js";
import { actionLog, actionsReady, describe, listActions, runAction } from "../platform-actions.js";

/**
 * The platform's actions over HTTP (server/platform-actions.js, defined in server/actions/): the catalog of this edition
 * with whether the person may run each one (anyone with a role reads it: the Designer and the Integration Hub list them),
 * a run as the person (Integration Hub › Actions' “Try it”: their role is checked for the action itself, and an agent's
 * permissions too when they run it as one) and the recent runs. Every console is told when a run is logged.
 */

addRules({
  changing: [["POST", /^\/api\/platform-actions\/[^/]+\/run$/, "missions.start", "Run a platform action (its own permission is checked too)"]],
  reads: [[/^\/api\/platform-actions\/log$/, "view.operations", "Platform actions: the recent runs, by whom and how they ended"]],
});

const RUN_PERMISSION = "missions.start";
const text = (value, max) => (typeof value === "string" ? value.trim().slice(0, max) : "");

/** Whether a person may run an action from the console: the route's permission, then the action's own. */
function verdictFor(identity, action) {
  const route = access.check(identity, RUN_PERMISSION);
  if (!route.ok) return route;
  return action.permission === null ? checkRole(identity) : access.check(identity, action.permission);
}

/** An action as the catalog shows it: its description, its permission and agent operation in words, and the person's verdict. */
function actionView(action, identity) {
  const verdict = verdictFor(identity, action);
  const permission = action.permission ? PERMISSION[action.permission] : null;
  const op = action.agentOp ? OPERATION[action.agentOp] : null;
  return {
    ...describe(action),
    permissionLabel: action.permission === null ? "Anyone with a role" : (permission?.label ?? (action.permission === "*" ? "Global Administrators" : action.permission)),
    permissionArea: permission?.area ?? null,
    agentOpLabel: op?.label ?? null,
    agentOpGroup: op?.group ?? null,
    youMay: verdict.ok,
    why: verdict.ok ? null : verdict.message,
  };
}

/** A run as the log keeps it, with the agent's name. */
const runView = (r) => ({ ...r, agentName: r.agent ? (AGENTS[r.agent]?.name ?? r.agent) : null });

export default async function register(app, { errorRoute, broadcast }) {
  await actionLog.load().catch((error) => console.warn("[actions] the recent runs could not be read:", error.message));
  // At most once a second, however many runs are logged.
  let pending = null;
  actionLog.on("run", () => {
    if (pending) return;
    pending = setTimeout(() => {
      pending = null;
      broadcast({ type: "actions.updated" });
    }, 1_000);
    pending.unref?.();
  });

  app.get(
    "/api/platform-actions",
    errorRoute(async (req) => {
      await actionsReady;
      const identity = req.identity ?? access.identity(req);
      return { edition: industry.active().id, runPermission: { key: RUN_PERMISSION, label: PERMISSION[RUN_PERMISSION]?.label ?? RUN_PERMISSION }, actions: listActions().map((a) => actionView(a, identity)) };
    }),
  );

  app.get("/api/platform-actions/log", (req, res) => {
    const limit = Math.min(300, Math.max(1, Math.round(Number(req.query.limit) || 60)));
    const runs = actionLog.recent({ action: text(req.query.action, 80) || null, missionId: text(req.query.missionId, 40) || null, agent: text(req.query.agent, 40) || null, limit });
    res.set("Cache-Control", "no-store").json({ runs: runs.map(runView) });
  });

  // { input, agent?, practice? }: as the person (the console), and as the agent too when one is named.
  app.post(
    "/api/platform-actions/:actionId/run",
    errorRoute(async (req) => {
      const identity = req.identity ?? access.identity(req);
      const agent = text(req.body?.agent, 40) || null;
      const input = req.body?.input && typeof req.body.input === "object" && !Array.isArray(req.body.input) ? req.body.input : {};
      return runAction(text(req.params.actionId, 80), input, { identity, agent, via: "console", practice: req.body?.practice === true });
    }),
  );
}
