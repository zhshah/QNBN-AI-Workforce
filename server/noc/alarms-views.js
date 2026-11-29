// The AI's view of the NOC's alarm console (query_network's `alarms`): the raw stream from every monitoring system and
// its root-cause groups, so Ask and the AI Orchestrator can say "143 alarms, one fibre cut" and why.
import { barsOf, kpiTiles } from "../visuals.js";
import { ALARM_SOURCES, alarmView } from "./alarm-storm.js";

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
function columnsOf(rows) {
  return Object.keys(rows[0] ?? {}).map((name) => {
    const values = rows.map((r) => r[name]).filter((v) => v != null && v !== "");
    const type = !values.length ? "string" : values.every((v) => typeof v === "number") ? (values.every(Number.isInteger) ? "int" : "real") : values.every((v) => typeof v === "boolean") ? "bool" : values.every((v) => typeof v === "string" && ISO.test(v)) ? "datetime" : "string";
    return { name, type };
  });
}
const table = (title, rows, more = {}) => (rows.length ? { type: "table", title, columns: columnsOf(rows), rows, ...more } : null);
const clock = (iso) => (iso ? new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Asia/Qatar" }) : null);
const text = (ctx, value, max = 160) => (typeof ctx?.data === "function" ? ctx.data(value, max) : String(value ?? "").slice(0, max));
const lower = (v) => String(v ?? "").toLowerCase().trim();

async function alarmsView(args, ctx) {
  const minutes = args.days ? Math.min(1440, Number(args.days) * 1440) : 60;
  const v = alarmView({ minutes });
  const q = lower(args.search ?? args.cable ?? args.id);
  const activeOnly = lower(args.status) === "active" || lower(args.status) === "open";
  const groups = v.groups.filter((g) => (!activeOnly || g.status === "active") && (!q || lower(`${g.title} ${g.target} ${g.key} ${g.incident?.id ?? ""}`).includes(q)));
  const raw = v.raw.filter((a) => !q || lower(`${a.object} ${a.text} ${a.segment ?? ""} ${a.site ?? ""} ${a.circuit ?? ""} ${a.cell ?? ""} ${a.incident ?? ""}`).includes(q));
  const top = v.groups.find((g) => g.incident && g.status === "active");
  const ref = ctx.cite({
    label: "QNBN NOC · alarm console",
    title: `${v.stats.raw.toLocaleString("en-US")} alarms in the last ${v.minutes >= 1440 ? `${Math.round(v.minutes / 1440)} day${v.minutes >= 2880 ? "s" : ""}` : `${v.minutes} minutes`} → ${v.stats.groups} root cause${v.stats.groups === 1 ? "" : "s"} (${v.stats.noiseRemovedPct}% noise removed)`,
    detail: top ? `${top.compression} · ${top.title}` : `${v.stats.activeIncidents} active incidents · from ${Object.entries(v.stats.bySource).filter(([, n]) => n).map(([k, n]) => `${ALARM_SOURCES[k].label} ${n}`).join(", ") || "no system"}`,
  });
  const rootCauses = groups.slice(0, 12).map((g) => ({ id: g.id, title: text(ctx, g.title, 120), status: g.status, severity: g.severity, alarms: g.count, compression: g.compression, noiseRemovedPct: g.noiseRemovedPct, confidence: g.confidence, reasoning: text(ctx, g.reasoning, 300), sources: g.sources.map((s) => `${s.label} ${s.count}`).join(", "), first: clock(g.firstAt), last: clock(g.lastAt), incident: g.incident?.id ?? null, mission: g.incident?.missionId ?? null, circuits: g.circuits, fiveGSites: g.cells }));
  const latest = raw.slice(0, 15).map((a) => ({ at: clock(a.at), severity: a.severity, source: a.sourceLabel, object: a.object, text: text(ctx, a.text, 180), incident: a.incident }));
  return {
    output: { ref, window: `${v.minutes} minutes to ${clock(v.at)}`, stats: { raw: v.stats.raw, rootCauses: v.stats.groups, noiseRemovedPct: v.stats.noiseRemovedPct, activeIncidents: v.stats.activeIncidents, bySeverity: v.stats.bySeverity, bySource: Object.fromEntries(Object.entries(v.stats.bySource).map(([k, n]) => [ALARM_SOURCES[k].label, n])) }, rootCauses, latest },
    rows: raw.length,
    visuals: [
      kpiTiles("Alarm console", [
        { label: "Raw alarms", value: v.stats.raw, tone: v.stats.bySeverity.critical ? "bad" : "info", hint: `last ${v.minutes} min · ${v.stats.bySeverity.critical} critical` },
        { label: "Root causes", value: v.stats.groups, tone: "ai", hint: `${v.stats.activeIncidents} active incident${v.stats.activeIncidents === 1 ? "" : "s"}` },
        { label: "Noise removed", value: v.stats.noiseRemovedPct, format: "pct", tone: "ok" },
        top ? { label: "Largest storm", value: top.count, tone: "bad", hint: top.title } : null,
        { label: "Active alarms", value: v.stats.active, tone: v.stats.active ? "warn" : "ok" },
      ]),
      barsOf("Alarms by source system", Object.entries(v.stats.bySource).map(([k, n]) => [ALARM_SOURCES[k].label, n]), { label: "Source", value: "Alarms" }),
      table("Root causes", rootCauses.map((g) => ({ RootCause: g.title, Alarms: g.alarms, NoiseRemovedPct: g.noiseRemovedPct, Confidence: g.confidence, Status: g.status }))),
    ].filter(Boolean),
    args: [q || null, activeOnly ? "active" : null, `${v.minutes} min`].filter(Boolean).join(" · "),
  };
}

export const views = {
  alarms: {
    describe: "alarms: the NOC's alarm console: the raw alarm stream of the last hour (days = longer) from the RFTS, the operators' NMS over A2A (Ooredoo, Vodafone), optical protection (APS), the 5G RAN, the DAS, the closures' IoT sensors and the central offices' BMS and power, correlated by topology into root causes (N alarms → 1 incident, noise removed, the reasoning, confidence and sources); search = a cable, site or incident; status active = active root causes only",
    run: alarmsView,
  },
};
