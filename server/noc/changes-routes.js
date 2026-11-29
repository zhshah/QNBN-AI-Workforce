// The change calendar's routes (server/noc/changes.js): the calendar, one item's detail, and the two actions on a
// conflict: move the works to the proposed window, and have Rania send the planned-works notice to the affected clients.
// The calendar carries the AI workforce's missions on its conflicts ("Let the agents resolve it":
// server/noc/noc-playbooks.js noc.resolve-conflict), so the console shows each beside its conflict.
import { changeCalendar } from "./changes.js";

/** The calendar with each conflict's AI workforce mission (the newest) and the conflict missions of the last week. */
async function withWorkforce(cal) {
  let list = [];
  try {
    list = (await import("../workflows.js")).workflows.list();
  } catch {
    list = [];
  }
  const week = Date.now() - 7 * 86_400_000;
  const byConflict = new Map();
  const missions = [];
  for (const w of list) {
    const c = w.data?.context;
    if (c?.kind !== "change-conflict" || !c.id) continue;
    const m = { id: w.id, status: w.status, statusText: w.statusText ?? null, playbook: c.playbook ?? null, conflict: { id: c.id, label: c.label ?? null }, startedAt: w.createdAt, updatedAt: w.updatedAt ?? w.createdAt, moved: changeCalendar.missionOf(w.id)?.moved ?? null };
    if (!byConflict.has(c.id)) byConflict.set(c.id, m);
    if (Date.parse(m.updatedAt) >= week && missions.length < 8) missions.push(m);
  }
  return { ...cal, conflicts: cal.conflicts.map((c) => ({ ...c, mission: byConflict.get(c.id) ?? null })), workforce: missions };
}

export const routes = [
  {
    method: "GET",
    path: "/api/noc/changes",
    label: "The change calendar: planned works, CAB change requests and change freezes night by night (?days=14), with the conflicts, a proposed window and the AI workforce's mission for each",
    handler: async (req) => withWorkforce(changeCalendar.view({ days: req.query?.days ?? 14, from: req.query?.from ?? null })),
  },
  {
    method: "GET",
    path: "/api/noc/changes/:id",
    label: "One planned works or change request: its window, the clients and circuits it touches, its conflicts and their proposals",
    handler: (req) => changeCalendar.detail(req.params.id),
  },
  {
    method: "POST",
    path: "/api/noc/changes/:id/reschedule",
    permission: "missions.manage",
    label: "Move planned works or a change request to its proposed window (or to a night you choose)",
    handler: (req, ctx) => changeCalendar.reschedule(req.params.id, { start: req.body?.start ?? null, end: req.body?.end ?? null, night: req.body?.night ?? null, days: req.body?.days ?? null, reason: req.body?.reason ?? null, by: ctx.by }),
  },
  {
    method: "POST",
    path: "/api/noc/changes/:id/notify",
    permission: "messages.send",
    label: "Send the planned-works notices: Rania emails every client the works touch",
    handler: (req, ctx) => changeCalendar.notify(req.params.id, { by: ctx.by }),
  },
];

export const service = { name: "changes", load: () => changeCalendar.load(), start: () => changeCalendar.start(), reset: () => changeCalendar.reset(), events: changeCalendar };
