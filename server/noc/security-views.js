// The AI's view of security in the NOC (query_network view "security"): the open cyber alerts (Microsoft Sentinel
// incidents), the OT alerts (Defender for IoT), the central offices' access anomalies and their power and cooling, with
// the NCSA reporting duty, so Ask and the AI Orchestrator answer from the same picture as the NOC's Security tab.
import { kpiTiles, timelineOf } from "../visuals.js";
import { securityView } from "./security.js";

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const clip = (text, max) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const dataOf = (ctx, text, max) => (typeof ctx?.data === "function" ? ctx.data(text, max) : clip(text, max));
function columnsOf(rows) {
  return Object.keys(rows[0] ?? {}).map((name) => {
    const values = rows.map((r) => r[name]).filter((v) => v != null && v !== "");
    const type = !values.length ? "string" : values.every((v) => typeof v === "number") ? (values.every(Number.isInteger) ? "int" : "real") : values.every((v) => typeof v === "boolean") ? "bool" : values.every((v) => typeof v === "string" && ISO.test(v)) ? "datetime" : "string";
    return { name, type };
  });
}
const table = (title, rows, more = {}) => (rows.length ? { type: "table", title, columns: columnsOf(rows), rows, ...more } : null);
const DOMAIN = { cyber: "Cyber", ot: "OT", physical: "Physical", plant: "Power & cooling" };
const TONE = { critical: "bad", high: "bad", medium: "warn", low: "info" };

/**
 * The answer for the AI from the Security view `v`. `status`: open (default), all, contained, closed or acknowledged;
 * `search`: words in an alert (a site, an account, a host); `id`: one alert (SEC-…, VIS-…, PLT-…).
 */
export function securityAnswer(v, args = {}, ctx = {}) {
  const status = clip(args.status, 20).toLowerCase() || "open";
  const words = clip(args.search, 60).toLowerCase();
  const id = clip(args.id, 40).toUpperCase();
  let list = v.alerts;
  if (id) list = list.filter((a) => a.id.toUpperCase() === id || String(a.number ?? "") === id.replace(/^SEC-/, ""));
  else {
    if (status === "open") list = list.filter((a) => a.open);
    else if (status !== "all") list = list.filter((a) => a.status === status);
    if (words) list = list.filter((a) => `${a.id} ${a.title} ${a.detail} ${a.site?.name ?? ""} ${a.domain} ${(a.entities ?? []).map((e) => e.value).join(" ")}`.toLowerCase().includes(words));
  }
  const s = v.summary;
  const ref = ctx.cite?.({
    label: "QNBN NOC · Security (Microsoft Sentinel)",
    title: id && list[0] ? `${list[0].sentinel?.label ?? list[0].id} · ${clip(list[0].title, 90)}` : `${s.open} open security alerts · ${s.waiting} waiting for a decision`,
    detail: [`${s.sentinel24h} Sentinel incidents in 24 hours`, `${s.contained24h} contained`, s.mttcMin != null ? `${s.mttcMin} min mean time to contain` : null, `${s.ncsaDue} NCSA reports due`, `${s.plant} central offices with a plant warning`].filter(Boolean).join(" · "),
  }) ?? null;
  const alerts = list.slice(0, 20).map((a) => ({
    id: a.id,
    sentinel: a.sentinel?.label ?? null,
    domain: DOMAIN[a.domain] ?? a.domain,
    severity: a.severityLabel,
    status: a.statusLabel,
    title: dataOf(ctx, a.title, 160),
    detail: dataOf(ctx, a.detail, 360),
    site: a.site?.name ?? null,
    detectedAt: a.at,
    source: a.product,
    rule: a.rule,
    mitre: (a.techniques ?? []).map(([tid, name]) => `${tid} ${name}`),
    waitingFor: a.open && a.decide ? dataOf(ctx, a.waiting, 200) : null,
    interimContainment: a.interim ?? null,
    playbook: a.playbook ?? [],
    ncsa: a.ncsa?.text ?? null,
    outcome: a.outcome ? dataOf(ctx, a.outcome, 200) : null,
    by: a.by ?? null,
    missionId: a.missionId ?? null,
    canContain: Boolean(a.actions?.contain),
  }));
  const output = {
    ref,
    at: v.at,
    filter: id ? { id } : { status, search: words || null },
    summary: s,
    alerts,
    centralOffices: v.plant.map((p) => ({ site: p.name, status: p.status, mains: p.mains, generator: p.generator, batteryPct: p.battery, hallC: p.temperature, notes: p.notes })),
    visitorsOnSite: v.visitors.onSite.map((x) => ({ request: x.id, site: x.siteName, client: x.client, visitors: x.visitors, until: x.slotEndAt })),
    ncsaRule: v.ncsa.rule,
    ncsaRunbook: v.ncsa.runbook,
  };
  const visuals = [
    kpiTiles("Security now", [
      { label: "Open alerts", value: s.open, tone: s.bySeverity.critical || s.bySeverity.high ? "bad" : s.open ? "warn" : "ok", hint: `${s.bySeverity.high} high · ${s.bySeverity.medium} medium · ${s.bySeverity.low} low` },
      { label: "Waiting for a decision", value: s.waiting, tone: s.waiting ? "warn" : "ok", hint: "Playbook ready: a person gives the go" },
      { label: "Sentinel incidents (24 h)", value: s.sentinel24h, tone: "info", hint: `${s.contained24h} contained · ${s.closed24h} closed by the SOC` },
      { label: "Mean time to contain", value: s.mttcMin, format: "num1", unit: "min", tone: "ok" },
      { label: "NCSA reports due", value: s.ncsaDue, tone: s.ncsaDue ? "warn" : "ok", hint: `${s.ncsaReported} reported in 24 hours` },
      { label: "Central offices with a plant warning", value: s.plant, tone: s.plant ? "bad" : "ok" },
    ]),
    table(
      id ? "Security alert" : status === "open" ? "Open security alerts" : "Security alerts",
      alerts.map((a) => ({ Alert: a.sentinel ?? a.id, Domain: a.domain, Severity: a.severity, Status: a.status, Title: clip(a.title, 80), Site: a.site ?? "", DetectedAt: a.detectedAt })),
    ),
    timelineOf(
      "Security · the last 24 hours",
      v.alerts.slice(0, 40).map((a) => ({ id: a.sentinel?.label ?? a.id, label: `${a.severityLabel} · ${clip(a.title, 80)}`, detail: `${a.statusLabel}${a.site ? ` · ${a.site.name}` : ""}`, start: a.at, end: a.doneAt ?? null, tone: a.open ? (TONE[a.severity] ?? "info") : "ok", kind: a.domain })),
    ),
    table("Central office power and cooling", v.plant.map((p) => ({ Site: p.name, Status: p.status, Mains: p.mains ? "on" : "off", Generator: p.generator, BatteryPct: p.battery, HallC: p.temperature }))),
  ].filter(Boolean);
  return { output, rows: alerts.length, visuals, args: id || `${status}${words ? ` · ${words}` : ""}` };
}

export const views = {
  security: {
    describe: "security: the NOC's security picture — open cyber alerts as Microsoft Sentinel incidents (sign-in anomalies on the NMS and the RFTS servers: impossible travel, brute force, a new admin account; blocked data exfiltration), OT alerts from Defender for IoT (central office BMS controllers, RFTS test heads), central office access anomalies (out-of-hours badges, tailgating, visitors past their slot) and the central offices' power and cooling, each with its status and the NCSA reporting duty (status: open (default), all, contained, closed, acknowledged; search: words such as a site, account or host; id: an alert SEC-…)",
    run: async (args, ctx) => securityAnswer(await securityView(), args, ctx),
  },
};
