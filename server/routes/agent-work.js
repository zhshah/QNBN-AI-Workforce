import { access, addRules } from "../access.js";
import { agentAccess } from "../agent-access.js";
import { agentIdentity } from "../agent-identity.js";
import { agentJobs } from "../agent-jobs.js";
import { agentTools, agentWork, cleanOutputs, startAgentJob, syncSkillsEdition } from "../agent-work.js";
import { industry } from "../industry.js";
import { AGENTS } from "../personas.js";
import { actionsReady, describe, getAction, listActions } from "../platform-actions.js";
import { skillsOf, skillsView, SKILLS } from "../skills.js";

/**
 * AI agent jobs (server/agent-work.js): a person gives an agent a goal in Agent 360 › Jobs and watches it work; the
 * agent's recent jobs and their traces; the tools it works with; and the skills with the platform actions each grants
 * (the Agent Studio, the Designer and Admin read them). Giving a job needs Start missions and scenarios (the same rule as
 * assigning an agent a mission: that body goes on to the route that assigns missions); following them, the operations.
 */

const KEY = "[a-z][a-z0-9_]{1,39}";
const JOB = /^AJ-[0-9A-F]{6}$/;
const MAX_RUNNING_EACH = 3;
const MAX_RUNNING = 12;

addRules({
  changing: [["POST", new RegExp(`^/api/agents/${KEY}/jobs$`), "missions.start", "Give an AI agent a job: a goal it works out with its tools, or one of its missions"]],
  reads: [
    [new RegExp(`^/api/agents/${KEY}/(jobs(/AJ-[0-9A-F]{6})?|tools)$`), "view.operations", "AI agent jobs: an agent's recent jobs with their live trace, and the tools it works with"],
    [/^\/api\/skills(\/actions)?$/, "role", "Skills: what each skill lets an agent do and the platform actions it grants"],
  ],
});

const bad = (message, status = 400, extra = {}) => Object.assign(new Error(message), { status, ...extra });
const clip = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const agentOf = (key) => {
  if (!AGENTS[key]) throw bad("Agent not found", 404);
  return AGENTS[key];
};

/** An action as a tool picker shows it: what it does, its risk and whether this agent asks a person before it. */
function toolView(action, agentKey = null) {
  const d = describe(action);
  const mode = agentKey && action.agentOp ? agentAccess.decide(agentKey, action.agentOp).mode : "allow";
  return { id: d.id, title: d.title, module: d.module, description: d.description, risk: d.risk, riskLabel: d.riskLabel, inputs: d.inputs.map((i) => ({ key: i.key, label: i.label, type: i.type, required: i.required })), ...(agentKey ? { asks: mode === "ask" } : {}) };
}

/** The actions a skill grants, as this edition offers them. */
function skillTools(ids) {
  const offered = new Map(listActions().map((a) => [a.id, a]));
  return ids.map((id) => offered.get(id)).filter(Boolean).map((a) => ({ id: a.id, title: a.title, module: a.module, risk: a.risk, riskLabel: describe(a).riskLabel }));
}

/** What a person asks for when giving a job, checked: { goal, actions, outputs, maxSteps } or a 400 with every problem. */
function jobInput(key, body, identity) {
  const errors = [];
  const goal = String(body?.goal ?? "").replace(/\r\n?/g, "\n").trim().slice(0, 2_000);
  if (goal.replace(/\s+/g, " ").length < 8) errors.push("Say what the job is, in a sentence");
  let actions = null;
  if (body?.actions != null) {
    if (!Array.isArray(body.actions) || body.actions.some((id) => typeof id !== "string")) errors.push("Tools: a list of the actions it may use");
    else if (body.actions.length) {
      actions = [...new Set(body.actions.map((id) => id.trim()))].slice(0, 40);
      const mine = new Set(agentTools(key, { identity, actions }).map((a) => a.id));
      const refused = actions.filter((id) => !mine.has(id));
      if (refused.length) errors.push(`${refused.slice(0, 3).map((id) => getAction(id)?.title ?? id).join(", ")}: not a tool ${AGENTS[key].name} may use for you here (this edition, its permissions and your role decide)`);
    }
  }
  const outputs = cleanOutputs(body?.outputs);
  if (Array.isArray(body?.outputs) && body.outputs.some((o) => !clip(o?.label, 60))) errors.push("Every result needs a name");
  const steps = Number(body?.maxSteps);
  const maxSteps = Number.isFinite(steps) ? Math.max(1, Math.min(12, Math.round(steps))) : 6;
  if (errors.length) throw bad(errors.join(" · "), 400, { errors });
  return { goal, actions, outputs: outputs.map(({ label, type, description }) => ({ label, type, description })), maxSteps };
}

export default async function register(app, { errorRoute, broadcast }) {
  await agentWork.load();
  syncSkillsEdition();
  industry.on("change", syncSkillsEdition);
  // Every console follows the jobs as they start, work and end (Agent 360 reads the job itself).
  agentWork.on("job", ({ job }) => broadcast({ type: "agent-job.updated", jobId: job.id, agent: job.agent, status: job.status, parent: job.parent ?? null }));

  app.get(
    "/api/skills",
    errorRoute(async () => {
      await actionsReady;
      return skillsView().map((s) => ({ ...s, tools: skillTools(s.actions) }));
    }),
  );
  // The actions a skill can grant (Admin › Skills): this edition's catalog.
  app.get(
    "/api/skills/actions",
    errorRoute(async () => {
      await actionsReady;
      return { edition: { id: industry.active().id, name: industry.active().name }, actions: listActions().map((a) => toolView(a)) };
    }),
  );

  // The tools the agent works with for the person asking: its skills' actions and the platform's open reads.
  app.get(
    "/api/agents/:agentKey/tools",
    errorRoute(async (req) => {
      const agent = agentOf(req.params.agentKey);
      await actionsReady;
      syncSkillsEdition();
      const identity = req.identity ?? access.identity(req);
      return { agent: { key: agent.key, name: agent.name }, skills: skillsOf(agent).map((k) => ({ key: k, label: SKILLS[k].label })), tools: agentTools(agent.key, { identity }).map((a) => toolView(a, agent.key)) };
    }),
  );

  app.get(
    "/api/agents/:agentKey/jobs",
    errorRoute((req) => {
      const agent = agentOf(req.params.agentKey);
      return { agent: { key: agent.key, name: agent.name }, jobs: agentWork.list({ agent: agent.key, limit: 30 }) };
    }),
  );

  app.get(
    "/api/agents/:agentKey/jobs/:jobId",
    errorRoute((req) => {
      agentOf(req.params.agentKey);
      const job = JOB.test(req.params.jobId) ? agentWork.get(req.params.jobId) : null;
      if (!job || job.agent !== req.params.agentKey) throw bad("Job not found", 404);
      return job;
    }),
  );

  // A goal for the agent, as the person: started at once, run in the background, followed live. A body without a goal
  // assigns the agent one of its missions (the route after this one).
  app.post("/api/agents/:agentKey/jobs", (req, res, next) => {
    if (typeof req.body?.goal !== "string") return next();
    return errorRoute(async () => {
      const key = req.params.agentKey;
      const agent = agentOf(key);
      const identity = req.identity ?? access.identity(req);
      await actionsReady;
      syncSkillsEdition();
      const held = agentIdentity.blocked(key);
      if (held) throw bad(`${agent.name} may not work: ${held.reason}`, 409);
      const input = jobInput(key, req.body, identity);
      const by = { name: identity.name, roles: access.effective(identity).roles.map((r) => ({ id: r.role.id, name: r.role.name })) };
      const rule = agentJobs.check(key, { trigger: "operator", by });
      if (!rule.ok) {
        agentJobs.log({ agent: key, trigger: "operator", outcome: "refused", what: clip(input.goal, 120), by: identity.name, reason: rule.reason });
        throw bad(rule.reason, rule.kind === "role" ? 403 : 409, { denied: rule.kind === "role", jobRule: rule.kind, action: `Give ${agent.name} a job` });
      }
      const running = agentWork.list({ limit: 200 }).filter((j) => j.status === "running");
      if (running.length >= MAX_RUNNING || running.filter((j) => j.by?.name === identity.name && j.agent === key).length >= MAX_RUNNING_EACH) throw bad(`${agent.name} is busy with other jobs: try again when one has finished`, 429);
      const { jobId } = startAgentJob({ agent: key, ...input, identity, via: "console" });
      access.audit(identity, { category: "job", action: "Gave an AI agent a job", target: `${agent.name} · ${clip(input.goal, 100)}`, detail: `${jobId}${input.actions ? ` · ${input.actions.length} tools chosen` : ""}${input.outputs.length ? ` · returns ${input.outputs.map((o) => o.label).join(", ")}` : ""}` });
      return { jobId, agent: key, status: "running" };
    })(req, res);
  });
}
