// The AI workforce over HTTP (mounted by server/noc/registry.js): the day's roll-up, the missions about a piece of work,
// the playbooks it can be handed, and the hand-over itself, which starts a real mission. Its service pushes every
// workforce change (a mission handed over, a workforce mission moving on) to the consoles as noc.workforce.updated.
import { loadNoc } from "./registry.js";
import { missionsFor, missionsForMany, parseContexts, playbookList, startForContext, todaySummary, watchMissions, workforceEvents } from "./workforce.js";

const text = (v, max) => String(v ?? "").trim().slice(0, max);
const AREAS = new Set(["noc", "planning", "ceo", "cto", "services"]);
const area = (v) => (AREAS.has(text(v, 20)) ? text(v, 20) : null);
const bad = (message) => Object.assign(new Error(message), { status: 400 });

export const service = {
  name: "workforce",
  load: async () => {},
  start: () => watchMissions(true),
  stop: () => watchMissions(false),
  reset: async () => workforceEvents.emit("change"),
  events: workforceEvents,
};

export const routes = [
  {
    method: "GET",
    path: "/api/noc/workforce/today",
    label: "The AI workforce today: what the agents did and are doing, with which people, partners and clients, and the value delivered",
    handler: (req) => todaySummary({ area: area(req.query.area), service: text(req.query.service, 20) || null, agent: text(req.query.agent, 40) || null }),
  },
  {
    method: "GET",
    path: "/api/noc/workforce/missions",
    label: "The AI workforce's missions about a piece of work (kind and id), or about many at once (contexts=kind:id,kind:id, at most 50: { byContext }): the cast, the live steps, what waits for a person and the value",
    handler: (req) => {
      const limit = Number(req.query.limit) || 6;
      if (req.query.contexts !== undefined) {
        const contexts = parseContexts(req.query.contexts);
        if (!contexts.length) throw bad("Say which pieces of work: contexts=kind:id,kind:id");
        return { byContext: missionsForMany(contexts, { limit }) };
      }
      return { missions: missionsFor(text(req.query.kind, 40), text(req.query.id, 120), { limit }) };
    },
  },
  {
    method: "GET",
    path: "/api/noc/workforce/playbooks",
    label: "The work the AI workforce can be handed, by area and service line",
    handler: async (req) => {
      await loadNoc();
      return { playbooks: playbookList({ area: area(req.query.area), service: text(req.query.service, 20) || null }) };
    },
  },
  {
    method: "POST",
    path: "/api/noc/workforce/start",
    permission: "missions.start",
    label: "Hand work to the AI workforce: a playbook starts as a mission with its agents, people, partners and clients",
    handler: async (req, ctx) => {
      const playbook = text(req.body?.playbook, 80);
      if (!playbook) throw bad("Say which playbook to hand to the AI workforce");
      const args = req.body?.args ?? {};
      if (typeof args !== "object" || Array.isArray(args) || JSON.stringify(args).length > 20_000) throw bad("The work's details (args) must be a small JSON object");
      return startForContext({ playbook, args, by: ctx?.by ?? null, asOperator: ctx?.asOperator ?? null });
    },
  },
];
