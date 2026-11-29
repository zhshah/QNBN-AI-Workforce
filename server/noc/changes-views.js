// The change calendar for Ask and the AI Orchestrator (query_network view "changes"): the works and changes over the
// next nights, the freezes and the conflicts with their proposed windows, from server/noc/changes.js.
import { NETWORK } from "../network-twin.js";
import { CLIENTS } from "../qnbn-data.js";
import { kpiTiles, mapOf, timelineOf } from "../visuals.js";
import { frame } from "../visuals-network.js";
import { changeCalendar } from "./changes.js";

const SEGMENT = Object.fromEntries(NETWORK.segments.map((s) => [s.id, s]));
const clip = (text, max) => {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const plural = (n, word, many = `${word}s`) => `${Number(n).toLocaleString("en-US")} ${n === 1 ? word : many}`;
const lower = (text) => String(text ?? "").toLowerCase().trim();
const TONE = { critical: "bad", high: "bad", medium: "warn", low: "info" };
const findClient = (text) => {
  const q = lower(text);
  if (!q) return null;
  return CLIENTS.find((c) => lower(c.id) === q || lower(c.short) === q || lower(c.name) === q) ?? CLIENTS.find((c) => lower(`${c.name} ${c.short}`).includes(q)) ?? null;
};
function table(title, rows) {
  if (!rows.length) return null;
  const columns = Object.keys(rows[0]).map((name) => ({ name, type: rows.every((r) => typeof r[name] === "number") ? "int" : "string" }));
  return { type: "table", title, columns, rows };
}
const conflictItem = (c) => ({ id: c.id, severity: c.severity, rule: c.label, night: c.nightLabel, title: c.title, reason: c.reason, works: c.items, move: (c.moves ?? []).map((m) => ({ id: m.id, to: m.proposal?.window ?? null })), advice: c.advice, circuits: c.circuits?.slice(0, 8) ?? [] });

export const views = {
  changes: {
    describe:
      "changes: the NOC's change calendar over the next N days (default 14): QNBN's planned works and the CAB's change requests night by night (00:00-05:00 window), the change freezes (Formula 1 at Lusail, the Doha Forum, MOEHE exams, Qatar National Day, match days at the stadiums) and the conflicts with a severity and a proposed window each (both paths of a critical circuit worked at once, two works on one ring the same night, works in a freeze, notice under 2 business days or QNBN's 10 working days, a window outside 00:00-05:00); id = one PW-… or CR-…, cable or client to filter",
    run: async (args, ctx) => {
      const data = (text, max) => (typeof ctx.data === "function" ? ctx.data(text, max) : clip(text, max));
      if (args.id) {
        let d;
        try {
          d = changeCalendar.detail(String(args.id).trim().toUpperCase());
        } catch (error) {
          return { error: error.message };
        }
        const i = d.item;
        const ref = ctx.cite({ label: `QNBN NOC · Change calendar · ${i.id}`, title: `${i.id} · ${clip(i.title, 90)}`, detail: [i.window, i.status, i.notice.given != null ? `${i.notice.given} working days' notice` : "clients not told yet", plural(d.conflicts.length, "conflict")].join(" · ") });
        return {
          output: {
            ref,
            works: { id: i.id, kind: i.source === "qnbn" ? "QNBN planned works" : "CAB change request", type: i.type, title: data(i.title, 160), detail: data(i.detail, 400), where: i.where, window: i.window, status: i.status, urgency: i.urgency, cab: i.cab, implementer: i.implementer, rollback: i.rollback, notice: i.notice, servicesAffected: i.servicesAffected, servicesDown: i.servicesDown, clients: i.clients.map((c) => c.name), criticalCircuits: i.circuits.filter((c) => c.criticality === "critical").map((c) => `${c.id} (${c.client}, ${c.role})`) },
            conflicts: d.conflicts.map(conflictItem),
            freezes: d.freezes.map((f) => ({ title: f.title, window: f.window, detail: f.detail })),
            noticesSent: d.notices ? { at: d.notices.at, by: d.notices.by, clients: d.notices.sent } : null,
          },
          rows: 1 + d.conflicts.length,
          visuals: [table(`Conflicts of ${i.id}`, d.conflicts.map((c) => ({ Severity: c.severity, Rule: c.label, Night: c.nightLabel, Proposal: c.proposal?.window ?? "duty manager decides" })))].filter(Boolean),
          args: i.id,
        };
      }
      const days = Math.max(1, Math.min(31, Number(args.days) || 14));
      const cal = changeCalendar.view({ days });
      const cable = String(args.cable ?? args.cables?.[0] ?? "").trim().toUpperCase();
      const client = args.client ? findClient(args.client) : null;
      if (args.client && !client) return { error: `No QNBN client matches “${clip(args.client, 40)}”.` };
      const items = cal.items.filter((i) => (!cable || i.segments.includes(cable)) && (!client || i.clientIds.includes(client.id)));
      const ids = new Set(items.map((i) => i.id));
      const conflicts = cal.conflicts.filter((c) => c.items.some((id) => ids.has(id)));
      const scope = [cable ? `on ${cable}` : null, client ? `for ${client.short}` : null].filter(Boolean).join(" ");
      const s = cal.summary;
      const critical = conflicts.filter((c) => c.severity === "critical").length;
      const ref = ctx.cite({ label: "QNBN NOC · Change calendar", title: `${plural(items.length, "planned job")}${scope ? ` ${scope}` : ""} over ${plural(days, "night")}: ${plural(conflicts.length, "conflict")}`, detail: [`${critical} critical`, `${plural(cal.freezes.length, "freeze")}`, s.tonight ? `tonight ${plural(s.tonight.items, "item")}, ${plural(s.tonight.conflicts, "conflict")}` : null, "00:00–05:00 window · 10 working days' notice"].filter(Boolean).join(" · ") });
      const lines = [];
      for (const c of conflicts.slice(0, 10)) {
        for (const id of c.items) {
          const it = cal.items.find((x) => x.id === id);
          const seg = it?.segment ? SEGMENT[it.segment] : null;
          if (seg && !lines.some((l) => l.id === seg.id)) lines.push({ id: seg.id, points: seg.points, tone: TONE[c.severity] === "bad" ? "cut" : "warn", label: seg.id });
        }
      }
      const map = lines.length ? mapOf("Where the conflicts are", { bbox: frame(lines.flatMap((l) => l.points), { minKm: 8 }), lines, legend: [{ tone: "cut", label: "Critical or high conflict" }, { tone: "warn", label: "Medium or low" }], open: "network" }) : null;
      return {
        output: {
          ref,
          from: cal.from,
          to: cal.to,
          window: cal.window.label,
          noticeRule: cal.notice.source,
          summary: { items: items.length, plannedWorks: items.filter((i) => i.source === "qnbn").length, changeRequests: items.filter((i) => i.source === "cab").length, conflicts: conflicts.length, bySeverity: { critical, high: conflicts.filter((c) => c.severity === "high").length, medium: conflicts.filter((c) => c.severity === "medium").length, low: conflicts.filter((c) => c.severity === "low").length }, tonight: s.tonight },
          conflicts: conflicts.slice(0, 12).map(conflictItem),
          works: items.slice(0, 30).map((i) => ({ id: i.id, kind: i.source === "qnbn" ? "planned works" : "change request", type: i.type, where: i.where, window: i.window, status: i.status, notice: i.notice.given != null ? `${i.notice.given} working days` : "not sent yet", clients: i.clientCount, worst: i.worst })),
          freezes: cal.freezes.map((f) => ({ title: f.title, window: f.window, scope: f.scope === "national" ? "national" : f.segments.join(", "), detail: data(f.detail, 220) })),
        },
        rows: items.length,
        visuals: [
          kpiTiles("Change calendar", [
            { label: "Works and changes", value: items.length, tone: "info", hint: `${plural(days, "night")} from ${cal.nights[0]?.label ?? cal.from}` },
            { label: "Conflicts", value: conflicts.length, tone: critical ? "bad" : conflicts.length ? "warn" : "ok", hint: `${critical} critical` },
            { label: "Tonight", value: s.tonight?.items ?? 0, tone: s.tonight?.worst === "critical" ? "bad" : s.tonight?.conflicts ? "warn" : "ok", hint: s.tonight ? `${plural(s.tonight.conflicts, "conflict")}` : null },
            { label: "Change freezes", value: cal.freezes.length, tone: "ai", hint: cal.freezes.slice(0, 2).map((f) => f.title.replace(/ \d{4}.*$/, "")).join(" · ") || null },
          ]),
          timelineOf(
            "Works, changes and freezes",
            [...items.map((i) => ({ id: i.id, label: `${i.id} · ${i.type} · ${i.where}`, detail: [i.status, i.worst ? `${i.worst} conflict` : null].filter(Boolean).join(" · "), start: i.start, end: i.end, tone: TONE[i.worst] ?? "ai", kind: "works" })), ...cal.freezes.map((f) => ({ id: f.id, label: f.title, detail: f.scope === "national" ? "national change freeze" : `freeze on ${f.segments.join(", ")}`, start: f.start, end: f.end, tone: "warn", kind: "freeze" }))],
          ),
          table("Conflicts", conflicts.slice(0, 12).map((c) => ({ Severity: c.severity, Rule: c.label, Night: c.nightLabel, Works: c.items.join(" + "), Move: (c.moves ?? []).map((m) => `${m.id} → ${m.proposal?.window ?? "duty manager"}`).join("; ") || "–" }))),
          map,
        ].filter(Boolean),
        args: [scope, `${days} nights`].filter(Boolean).join(" · "),
      };
    },
  },
};
