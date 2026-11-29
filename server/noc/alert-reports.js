// The NOC's alert reports: over the last 24 hours, 7, 30 or 90 days, the alerts raised and resolved, the mean time to
// acknowledge (MTTA) and to resolve (MTTR) from the alert centre's own times, the SLA targets met, escalations, false
// positives, how much the AI agents triaged and resolved against people, by severity, source, shift and assignee, the
// noisiest resources and the trend. Exported as CSV (one row per alert) and emailed to the duty managers or addresses.
import { config } from "../config.js";
import { AGENTS } from "../personas.js";
import { auditLog } from "../audit-log.js";
import { alertCentre } from "./alert-centre.js";
import { recipientOfMember } from "./alert-escalation.js";
import { SEVERITIES, SEVERITY_LABEL } from "./alert-settings.js";
import { shifts, zoneDay, zoneOffset } from "./shifts.js";

const MIN = 60_000;
const H = 60 * MIN;
const DAY = 24 * H;
export const RANGES = { "24h": { ms: DAY, bucket: H, label: "the last 24 hours" }, "7d": { ms: 7 * DAY, bucket: 6 * H, label: "the last 7 days" }, "30d": { ms: 30 * DAY, bucket: DAY, label: "the last 30 days" }, "90d": { ms: 90 * DAY, bucket: DAY, label: "the last 90 days" } };
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[A-Za-z]{2,24}$/;

const ms = (v) => (v ? Date.parse(v) : NaN);
const iso = (t) => new Date(t).toISOString();
const round1 = (n) => Math.round(n * 10) / 10;
const avg = (list) => {
  const xs = list.filter((x) => Number.isFinite(x));
  return xs.length ? round1(xs.reduce((s, x) => s + x, 0) / xs.length) : null;
};
const pct = (part, whole) => (whole ? Math.round((100 * part) / whole) : null);
const mins = (a, b) => (Number.isFinite(ms(a)) && Number.isFinite(ms(b)) ? Math.max(0, (ms(b) - ms(a)) / MIN) : NaN);
const fail = (status, message) => Object.assign(new Error(message), { status });
const ackBreached = (a, now) => {
  const due = ms(a.sla?.ackDueAt);
  const at = ms(a.acknowledgedAt) || ms(a.resolvedAt) || now;
  return Boolean(a.sla?.ackBreached) || (Number.isFinite(due) && at > due);
};
const resolveBreached = (a, now) => {
  const due = ms(a.sla?.resolveDueAt);
  return Boolean(a.sla?.resolveBreached) || (Number.isFinite(due) && (ms(a.resolvedAt) || now) > due);
};
const done = (a) => ["resolved", "closed"].includes(a.status);

export const rangeOf = (value) => (RANGES[value] ? value : "7d");

/** A bucket's start in the organisation's time (hours on the hour, days at midnight). */
function bucketStart(t, size) {
  const offset = zoneOffset(t);
  return Math.floor((t + offset) / size) * size - offset;
}

/** The report of a range ("24h", "7d", "30d" or "90d"). */
export function alertReport({ range = "7d", now = Date.now(), alerts = null } = {}) {
  const r = rangeOf(range);
  const span = RANGES[r];
  const from = now - span.ms;
  const all = alerts ?? alertCentre.all();
  const raised = all.filter((a) => ms(a.createdAt) >= from && ms(a.createdAt) <= now);
  const resolved = all.filter((a) => ms(a.resolvedAt) >= from && ms(a.resolvedAt) <= now);
  const acked = raised.filter((a) => a.acknowledgedAt);
  const ackEligible = raised.filter((a) => a.acknowledgedAt || a.resolvedAt || now > ms(a.sla?.ackDueAt));
  const resolveEligible = raised.filter((a) => a.resolvedAt || now > ms(a.sla?.resolveDueAt));
  const fp = resolved.filter((a) => a.resolution?.code === "false-positive");
  const by = (list, keyOf) => {
    const m = new Map();
    for (const a of list) {
      const k = keyOf(a);
      if (k == null) continue;
      m.set(k, [...(m.get(k) ?? []), a]);
    }
    return m;
  };
  const bySource = by(raised, (a) => a.source?.id);
  const byShift = by(raised, (a) => a.shift?.crew ?? null);
  // Who handled it: who resolved it, else who has it.
  const handler = (a) => (a.resolvedBy && a.resolvedBy.kind !== "source" ? { name: a.resolvedBy.name, kind: a.resolvedBy.kind } : a.assignee ? { name: a.assignee.name, kind: a.assignee.kind === "agent" ? "agent" : "person" } : null);
  const byAssignee = by(
    all.filter((a) => (ms(a.createdAt) >= from || ms(a.resolvedAt) >= from) && handler(a)),
    (a) => `${handler(a).kind}:${handler(a).name}`,
  );
  const noisy = new Map();
  for (const a of raised) {
    const name = a.resource?.name || a.title;
    const e = noisy.get(name) ?? { resource: name, raised: 0, occurrences: 0, site: a.resource?.site ?? null };
    e.raised += 1;
    e.occurrences += a.count ?? 1;
    noisy.set(name, e);
  }
  const first = bucketStart(from, span.bucket);
  const count = Math.ceil((now - first) / span.bucket);
  const trend = Array.from({ length: count }, (_, i) => ({ at: iso(first + i * span.bucket), raised: 0, resolved: 0 }));
  for (const a of raised) {
    const i = Math.floor((ms(a.createdAt) - first) / span.bucket);
    if (trend[i]) trend[i].raised += 1;
  }
  for (const a of resolved) {
    const i = Math.floor((ms(a.resolvedAt) - first) / span.bucket);
    if (trend[i]) trend[i].resolved += 1;
  }
  return {
    range: r,
    label: span.label,
    from: iso(from),
    to: iso(now),
    kpis: {
      raised: raised.length,
      resolved: resolved.length,
      open: all.filter((a) => !done(a)).length,
      mttaMin: avg(acked.map((a) => mins(a.createdAt, a.acknowledgedAt))),
      mttrMin: avg(resolved.map((a) => mins(a.createdAt, a.resolvedAt))),
      ackSlaPct: pct(ackEligible.filter((a) => !ackBreached(a, now)).length, ackEligible.length),
      resolveSlaPct: pct(resolveEligible.filter((a) => !resolveBreached(a, now)).length, resolveEligible.length),
      escalated: raised.filter((a) => (a.escalation?.maxLevel ?? 0) >= 2 || a.status === "escalated").length,
      falsePositivePct: pct(fp.length, resolved.length),
      agentTriaged: raised.filter((a) => a.agent?.triage === "done").length,
      agentResolved: resolved.filter((a) => a.resolvedBy?.kind === "agent").length,
      humanResolved: resolved.filter((a) => a.resolvedBy?.kind === "person").length,
      sourceResolved: resolved.filter((a) => a.resolvedBy?.kind === "source").length,
      repeats: raised.reduce((s, a) => s + Math.max(0, (a.count ?? 1) - 1), 0),
    },
    bySeverity: SEVERITIES.map((severity) => {
      const list = raised.filter((a) => a.severity === severity);
      return { severity, raised: list.length, mttaMin: avg(list.filter((a) => a.acknowledgedAt).map((a) => mins(a.createdAt, a.acknowledgedAt))), mttrMin: avg(list.filter((a) => a.resolvedAt).map((a) => mins(a.createdAt, a.resolvedAt))) };
    }),
    bySource: [...bySource.entries()].map(([id, list]) => ({ id, name: list[0].source.name, kind: list[0].source.kind, raised: list.length, falsePositive: list.filter((a) => a.resolution?.code === "false-positive").length })).sort((a, b) => b.raised - a.raised),
    noisy: [...noisy.values()].sort((a, b) => b.raised - a.raised || b.occurrences - a.occurrences).slice(0, 10),
    byShift: [...byShift.entries()].map(([crew, list]) => ({ crew, raised: list.length, mttaMin: avg(list.filter((a) => a.acknowledgedAt).map((a) => mins(a.createdAt, a.acknowledgedAt))), mttrMin: avg(list.filter((a) => a.resolvedAt).map((a) => mins(a.createdAt, a.resolvedAt))) })).sort((a, b) => a.crew.localeCompare(b.crew)),
    byAssignee: [...byAssignee.values()].map((list) => ({ name: handler(list[0]).name, kind: handler(list[0]).kind, handled: list.length, mttrMin: avg(list.filter((a) => a.resolvedAt).map((a) => mins(a.createdAt, a.resolvedAt))) })).sort((a, b) => b.handled - a.handled).slice(0, 20),
    trend,
    generatedAt: iso(now),
  };
}

// ---------- CSV ----------
const COLUMNS = ["id", "title", "severity", "status", "source", "source_kind", "resource", "resource_type", "site", "segment", "service", "count", "raised_at", "acknowledged_at", "acknowledged_by", "resolved_at", "resolved_by", "resolved_by_kind", "resolution", "minutes_to_acknowledge", "minutes_to_resolve", "ack_breached", "resolve_breached", "escalation_level", "assignee", "crew", "duty_manager", "ai_triage", "incident", "mission", "tags"];
/** A CSV cell: quoted when needed, and never read as a formula by a spreadsheet. */
function cell(value) {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** The alerts raised in a range, one row each (UTF-8 with a byte order mark, for Excel). */
export function alertReportCsv({ range = "7d", now = Date.now() } = {}) {
  const r = rangeOf(range);
  const from = now - RANGES[r].ms;
  const rows = alertCentre
    .all()
    .filter((a) => ms(a.createdAt) >= from && ms(a.createdAt) <= now)
    .map((a) => {
      const tta = mins(a.createdAt, a.acknowledgedAt);
      const ttr = mins(a.createdAt, a.resolvedAt);
      return [a.id, a.title, a.severity, a.status, a.source?.name, a.source?.kind, a.resource?.name, a.resource?.type, a.resource?.site, a.resource?.segment, a.service, a.count, a.createdAt, a.acknowledgedAt, a.acknowledgedBy?.name, a.resolvedAt, a.resolvedBy?.name, a.resolvedBy?.kind, a.resolution?.code, Number.isFinite(tta) ? round1(tta) : "", Number.isFinite(ttr) ? round1(ttr) : "", ackBreached(a, now) ? "yes" : "no", resolveBreached(a, now) ? "yes" : "no", a.escalation?.maxLevel ?? a.escalation?.level ?? 0, a.assignee?.name, a.shift?.crew, a.shift?.dutyManager, a.agent?.triage, a.links?.incidentId, a.links?.missionId, (a.tags ?? []).join(" ")];
    });
  const text = `\uFEFF${[COLUMNS, ...rows].map((row) => row.map(cell).join(",")).join("\r\n")}\r\n`;
  return { buffer: Buffer.from(text, "utf8"), filename: `noc-alerts-${r}-${zoneDay(now)}.csv`, contentType: "text/csv; charset=utf-8", rows: rows.length };
}

// ---------- the report by email ----------
const fmt = (n, unit = "") => (n === null || n === undefined ? "–" : `${Number(n).toLocaleString("en-US")}${unit}`);

/** The report as the mailer's blocks. */
export function reportEmail(rep) {
  const k = rep.kpis;
  const link = `${config.publicHost ? `https://${config.publicHost}` : `http://localhost:${config.port}`}/?view=noc&section=reports`;
  return {
    subject: `NOC alert report · ${rep.label}: ${k.raised} raised, ${k.resolved} resolved`,
    heading: "NOC alert report",
    subheading: `${rep.label} · to ${new Date(rep.to).toLocaleString("en-GB", { timeZone: config.hotel.timeZone || "Asia/Qatar", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}`,
    blocks: [
      { type: "paragraph", text: `${fmt(k.raised)} alerts were raised and ${fmt(k.resolved)} resolved over ${rep.label}; ${fmt(k.open)} are open now. The NOC agent triaged ${fmt(k.agentTriaged)}.` },
      {
        type: "facts",
        rows: [
          ["Mean time to acknowledge", fmt(k.mttaMin, " min")],
          ["Mean time to resolve", fmt(k.mttrMin, " min")],
          ["Acknowledged on time", fmt(k.ackSlaPct, "%")],
          ["Resolved on time", fmt(k.resolveSlaPct, "%")],
          ["Escalated", fmt(k.escalated)],
          ["False positives", fmt(k.falsePositivePct, "%")],
          ["Resolved by people · AI agents · the tools", `${fmt(k.humanResolved)} · ${fmt(k.agentResolved)} · ${fmt(k.sourceResolved)}`],
        ],
      },
      { type: "list", title: "By severity", items: rep.bySeverity.filter((s) => s.raised).map((s) => `${SEVERITY_LABEL[s.severity]}: ${s.raised} raised · MTTA ${fmt(s.mttaMin, " min")} · MTTR ${fmt(s.mttrMin, " min")}`) },
      rep.noisy.length ? { type: "list", title: "The noisiest resources", items: rep.noisy.slice(0, 5).map((n) => `${n.resource}: ${n.raised} alerts, ${n.occurrences} firings`) } : null,
      rep.byShift.length ? { type: "list", title: "By shift", items: rep.byShift.map((s) => `${s.crew}: ${s.raised} raised · MTTA ${fmt(s.mttaMin, " min")} · MTTR ${fmt(s.mttrMin, " min")}`) } : null,
      { type: "paragraph", text: link },
    ].filter(Boolean),
  };
}

/** Emails the report: `to` is ["duty-managers"] (every crew's duty NOC manager) and/or email addresses. */
export async function sendAlertReport({ range = "7d", to = ["duty-managers"] } = {}, identity = null, { now = Date.now(), send = null } = {}) {
  const list = (Array.isArray(to) ? to : [to]).map((x) => String(x ?? "").trim()).filter(Boolean).slice(0, 30);
  if (!list.length) throw fail(400, "Choose who gets the report: duty-managers or email addresses");
  const bad = list.filter((x) => x !== "duty-managers" && !EMAIL.test(x));
  if (bad.length) throw fail(400, `Not an email address: ${bad.slice(0, 3).join(", ")}`);
  const recipients = new Map();
  for (const x of list) {
    if (x === "duty-managers") {
      for (const crew of shifts.crews()) {
        for (const m of crew.members.filter((p) => p.role === "duty-manager")) {
          const p = await recipientOfMember(m);
          const address = p.realEmail || p.email;
          recipients.set(address ? address.toLowerCase() : `name:${p.name}`, { name: p.name, role: p.role, email: address, realEmail: p.realEmail, key: p.contactKey ?? null });
        }
      }
    } else recipients.set(x.toLowerCase(), { name: x, role: null, email: x, realEmail: x, key: null });
  }
  const rep = alertReport({ range, now });
  const mail = reportEmail(rep);
  const deliver =
    send ??
    (async (person) => {
      if (!person.email) return { ok: false, detail: "No email address on file" };
      const { mailer } = await import("../mailer.js");
      if (!mailer.ready) return { ok: false, detail: "No sending mailbox is set up (Admin › Communications)" };
      const e = await mailer.send({ agentKey: AGENTS.operations ? "operations" : null, to: { key: person.key, name: person.name, role: person.role, email: person.email, realEmail: person.realEmail }, kind: "noc-report", ...mail });
      const ok = ["sent", "queued"].includes(e?.status);
      return { ok, detail: ok ? `Emailed ${e.deliveredTo}${e.status === "queued" ? " (in the outbox)" : ""}` : (e?.reason ?? `Not sent (${e?.status ?? "no record"})`) };
    });
  const sent = [];
  for (const person of recipients.values()) {
    let r;
    try {
      r = await deliver(person, mail);
    } catch (error) {
      r = { ok: false, detail: error.message };
    }
    sent.push({ to: person.name === person.email ? person.email : `${person.name}${person.email ? ` <${person.email}>` : ""}`, ok: Boolean(r?.ok), detail: r?.detail ?? null });
  }
  auditLog.record({ category: "data", action: `Sent the NOC alert report (${rep.label})`, actor: identity ?? undefined, target: "NOC › Reports", detail: `${sent.filter((s) => s.ok).length} of ${sent.length} delivered`, source: "noc-alerts", data: { range: rep.range, recipients: sent.length } });
  return { sent, range: rep.range };
}
