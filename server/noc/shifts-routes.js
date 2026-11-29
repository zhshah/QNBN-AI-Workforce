// The NOC's shifts and on-call (server/noc/shifts.js): who is on shift and on call now and next, the crews, the next 14
// days and the pattern; a Global Administrator saves the rota, a NOC manager swaps a crew for one shift; and this
// shift's workload, split between people and the AI agents (from the Alert centre). Its "change" reaches the consoles as
// noc.shifts.updated.
import { AGENTS } from "../personas.js";
import { alertCentre } from "./alert-centre.js";
import { shifts } from "./shifts.js";

const body = (req) => (req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {});

/** Whether the person may see the rota's phone numbers in full (the Global Administrator who edits the rota). */
async function seesPhones(req) {
  try {
    const { access } = await import("../access.js");
    return Boolean(req.identity && access.effective(req.identity).all);
  } catch {
    return false;
  }
}

/** This shift's work so far: each person's and each AI agent's alerts, and the split between them. */
export function workload({ now = Date.now(), alerts = alertCentre.all() } = {}) {
  const shift = shifts.shiftAt(now);
  const from = Date.parse(shift.startsAt);
  const inShift = (t) => Number.isFinite(Date.parse(t)) && Date.parse(t) >= from && Date.parse(t) <= now;
  const people = new Map();
  const agents = new Map();
  const person = (who) => {
    const key = who.id ?? who.name;
    if (!people.has(key)) people.set(key, { id: who.id ?? null, name: who.name, open: 0, acknowledged: 0, resolved: 0 });
    return people.get(key);
  };
  const agent = (key, name) => {
    const k = AGENTS[key] ? key : (Object.values(AGENTS).find((a) => a?.name === name)?.key ?? key ?? name);
    if (!agents.has(k)) agents.set(k, { key: k, name: AGENTS[k]?.name ?? name, triaged: 0, resolved: 0, acknowledged: 0, missions: 0 });
    return agents.get(k);
  };
  for (const m of shift.members) person({ id: m.id, name: m.name });
  let byPeople = 0;
  let byAgents = 0;
  for (const a of alerts) {
    if (["open", "acknowledged", "escalated", "suppressed"].includes(a.status) && a.assignee?.kind === "person") person(a.assignee).open += 1;
    if (inShift(a.acknowledgedAt) && a.acknowledgedBy) {
      if (a.acknowledgedBy.kind === "agent") {
        agent(a.acknowledgedBy.id, a.acknowledgedBy.name).acknowledged += 1;
        byAgents += 1;
      } else if (a.acknowledgedBy.kind === "person") {
        person(a.acknowledgedBy).acknowledged += 1;
        byPeople += 1;
      }
    }
    if (inShift(a.resolvedAt) && a.resolvedBy) {
      if (a.resolvedBy.kind === "agent") {
        agent(a.resolvedBy.id, a.resolvedBy.name).resolved += 1;
        byAgents += 1;
      } else if (a.resolvedBy.kind === "person") {
        person(a.resolvedBy).resolved += 1;
        byPeople += 1;
      }
    }
    if (a.agent?.triage === "done" && inShift(a.agent.at)) {
      const ag = agent(null, a.agent.by);
      ag.triaged += 1;
      if (a.agent.missionId) ag.missions += 1;
      byAgents += 1;
    }
  }
  const total = byPeople + byAgents;
  const pctPeople = total ? Math.round((100 * byPeople) / total) : 0;
  return {
    shift,
    people: [...people.values()].sort((a, b) => b.open + b.acknowledged + b.resolved - (a.open + a.acknowledged + a.resolved) || a.name.localeCompare(b.name)),
    agents: [...agents.values()].sort((a, b) => b.triaged + b.resolved - (a.triaged + a.resolved) || a.name.localeCompare(b.name)),
    split: { byPeople: pctPeople, byAgents: total ? 100 - pctPeople : 0, actions: { people: byPeople, agents: byAgents, total } },
    generatedAt: new Date(now).toISOString(),
  };
}

export const routes = [
  {
    method: "GET",
    path: "/api/noc/shifts",
    permission: "view.operations",
    label: "The NOC's shifts and on-call: now and next, the crews, the next 14 days, the pattern and the time zone",
    handler: async (req) => {
      await shifts.load();
      return shifts.view({ phones: await seesPhones(req) });
    },
  },
  {
    method: "PUT",
    path: "/api/noc/shifts/rota",
    permission: "*",
    label: "Save the NOC's rota: the crews with their people and on-call, and the shift pattern",
    handler: (req) => shifts.setRota(body(req), req.identity ?? null),
  },
  {
    method: "POST",
    path: "/api/noc/shifts/override",
    permission: "missions.manage",
    label: "Swap the crew of one NOC shift (a date's day or night), with the reason",
    handler: (req) => shifts.override(body(req), req.identity ?? null),
  },
  {
    method: "GET",
    path: "/api/noc/shifts/workload",
    permission: "view.operations",
    label: "This NOC shift's workload: each person's and each AI agent's alerts, and the split between people and agents",
    handler: async () => {
      await Promise.all([shifts.load(), alertCentre.load()]);
      return workload();
    },
  },
];

export const service = { name: "shifts", load: () => shifts.load(), reset: () => shifts.reset(), events: shifts };
