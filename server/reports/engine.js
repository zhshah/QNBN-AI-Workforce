import { auditLog } from "../audit-log.js";
import { config } from "../config.js";
import { AGENTS } from "../personas.js";
import { aiCost, aiUsageReport } from "./ai.js";
import { agents, approvals, communications, dataAccess, people } from "./activity.js";
import { reportOf } from "./catalog.js";
import { compliance } from "./compliance.js";
import { bad, clip, logOnce, money, n, round, Run, tokens } from "./kit.js";
import { integrations, noc, systemHealthReport } from "./operations.js";
import { clockOf, dateTime, isoDay, periodOf, shortDateTime, zoneOf } from "./periods.js";
import { accessReport, adminChanges, security } from "./security.js";

/**
 * Making a report: the document every report shares (one shape, so the Reports page renders them all), its CSV, its
 * email summary and sending it. A source that cannot be read leaves what is known, with the reason in `degraded`.
 */

const BUILDERS = { security, access: accessReport, "admin-changes": adminChanges, people, agents, "ai-usage": aiUsageReport, "ai-cost": aiCost, approvals, communications, integrations, "system-health": systemHealthReport, noc, "data-access": dataAccess, compliance };
export const MAX_RECIPIENTS = 20;
const EMAIL = /^[^\s@<>()",;:]{1,64}@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,24}$/;
const REF = /^(user|contact):[A-Za-z0-9._@:-]{1,120}$/;
const DEFAULT_CURRENCY = { code: "QAR", qarPerUsd: 3.64 };

/** The currency the console shows amounts in (Admin › AI control center › Budget); amounts stay in US dollars. */
async function currencyNow() {
  try {
    const { currency } = await import("../routes/ai-control.js");
    return currency();
  } catch (error) {
    logOnce(`currency|${error.message}`, `[reports] the currency could not be read: ${error.message}`);
    return DEFAULT_CURRENCY;
  }
}

/**
 * A report over a period: { period, from, to } (from and to for "custom"). `identity` is who runs it (null: the report
 * scheduler, named by `by`). Throws 404 for an unknown report and 400 for a period that is not one.
 */
export async function runReport(id, input = {}, { identity = null, now = Date.now(), by = null } = {}) {
  const report = reportOf(id);
  if (!report) throw bad(`There is no report “${clip(id, 40)}”`, 404);
  const timeZone = zoneOf();
  const period = periodOf(input, now, timeZone);
  const run = new Run({ report, period, now, timeZone });
  run.currency = await currencyNow();
  let body = {};
  try {
    body = (await BUILDERS[report.id](run)) ?? {};
  } catch (error) {
    run.degrade(`The report could not be made in full: ${clip(error.message, 200)}`);
    logOnce(`${report.id}|build|${error.message}`, `[reports] ${report.title} could not be made in full: ${error.stack ?? error.message}`);
  }
  const who = identity ? { name: identity.name ?? null, upn: identity.upn ?? identity.signedInAs ?? null } : by;
  return {
    id: report.id,
    title: report.title,
    category: report.category,
    description: report.description,
    period,
    generatedAt: new Date(now).toISOString(),
    generatedBy: who ?? null,
    timeZone,
    store: auditLog.mode,
    degraded: run.problems.join(" · ") || null,
    note: run.notes.join(" · ") || null,
    currency: run.currency,
    summary: body.summary ?? "",
    kpis: body.kpis ?? [],
    charts: body.charts ?? [],
    tables: body.tables ?? [],
    findings: body.findings ?? [],
    links: body.links ?? [],
  };
}

// ---------- values in words, for a CSV file and an email ----------

const UNIT = { pct: "%", tokens: "tokens", ms: "ms", min: "min", count: "", number: "", text: "" };
/** A spreadsheet's local time: "2026-11-28 14:05". */
const localTime = (value, timeZone) => {
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? `${isoDay(ms, timeZone)} ${clockOf(ms, timeZone)}` : "";
};
/** An amount in US dollars as the organisation's currency, as a number. */
const amount = (usd, currency) => (usd == null || !Number.isFinite(Number(usd)) ? null : round(currency?.code === "QAR" ? Number(usd) * (Number(currency.qarPerUsd) || 3.64) : Number(usd), 4));
const durationWords = (ms) => {
  const m = Math.max(0, Number(ms) || 0) / 60_000;
  return m < 1.5 ? "a minute" : m < 90 ? `${Math.round(m)} minutes` : m < 36 * 60 ? `${round(m / 60, 1)} hours` : `${Math.round(m / 1440)} days`;
};
const actorText = (actor) => (!actor ? "" : actor.upn && actor.upn !== actor.name ? `${actor.name} (${actor.upn})` : (actor.name ?? ""));

/** A figure with its unit, as people read it: "1,234", "12.5%", "QAR 4.20", "1.2M tokens". */
function valueText(value, unit, currency) {
  if (value == null || value === "") return "–";
  switch (unit) {
    case "usd":
      return money(value, currency);
    case "pct":
      return `${round(value, 1)}%`;
    case "tokens":
      return `${tokens(value)} tokens`;
    case "ms":
      return `${n(value)} ms`;
    case "min":
      return `${round(value, 1).toLocaleString("en-US")} min`;
    case "text":
      return String(value);
    default:
      return n(value);
  }
}

const kpiText = (k, currency) => (k.text != null ? k.text : valueText(k.value, k.unit, currency));

/** A table cell as text for an email. */
function cellText(column, row, doc) {
  const value = row[column.key];
  if (value == null || value === "") return "";
  switch (column.type) {
    case "actor":
      return value?.name ?? "";
    case "time":
      return shortDateTime(Date.parse(value), doc.timeZone);
    case "duration":
      return durationWords(value);
    case "tone":
      return row[`${column.key}Text`] ?? String(value);
    case "usd":
    case "pct":
    case "tokens":
    case "ms":
    case "min":
      return valueText(value, column.type, doc.currency);
    case "count":
    case "number":
      return n(value);
    default:
      return clip(value, 160);
  }
}

// ---------- CSV ----------

/** A CSV cell: numbers plain; text quoted when it must be, and never run as a formula by a spreadsheet. */
export function csvCell(value) {
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  let text = value == null ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function csvHeader(column, doc) {
  const unit = { usd: doc.currency?.code ?? "USD", time: doc.timeZone, duration: "min", pct: "%", ms: "ms", min: "min" }[column.type];
  return unit ? `${column.label} (${unit})` : column.label;
}

function csvValue(column, row, doc) {
  const value = row[column.key];
  switch (column.type) {
    case "actor":
      return actorText(value);
    case "time":
      return value ? localTime(value, doc.timeZone) : "";
    case "usd":
      return amount(value, doc.currency);
    case "duration":
      return value == null ? null : round(Number(value) / 60_000, 1);
    case "tone":
      return row[`${column.key}Text`] ?? value ?? "";
    case "count":
    case "number":
    case "pct":
    case "tokens":
    case "ms":
    case "min":
      return value == null || value === "" ? null : Number(value);
    default:
      return value == null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
  }
}

function csvTable(table, doc, lines) {
  const line = (cells) => lines.push(cells.map(csvCell).join(","));
  line(table.columns.map((c) => csvHeader(c, doc)));
  for (const row of table.rows) line(table.columns.map((c) => csvValue(c, row, doc)));
}

/**
 * The report as CSV (UTF-8 with a byte order mark, CRLF): a title block, the key figures and every table; with `tableId`,
 * only that table. { text, filename, rows }.
 */
export function reportCsv(doc, tableId = null) {
  const lines = [];
  const line = (cells) => lines.push(cells.map(csvCell).join(","));
  const day = isoDay(Date.parse(doc.generatedAt), doc.timeZone);
  let rows = 0;
  if (tableId) {
    const table = doc.tables.find((t) => t.id === tableId);
    if (!table) throw bad(`This report has no table “${clip(tableId, 60)}”`, 404);
    csvTable(table, doc, lines);
    rows = table.rows.length;
  } else {
    line(["Report", doc.title]);
    line(["Period", doc.period.label]);
    line(["From", localTime(doc.period.from, doc.timeZone)]);
    line(["To", localTime(doc.period.to, doc.timeZone)]);
    line(["Time zone", doc.timeZone]);
    line(["Generated", localTime(doc.generatedAt, doc.timeZone)]);
    line(["By", actorText(doc.generatedBy)]);
    if (doc.degraded) line(["Not complete", doc.degraded]);
    if (doc.note) line(["Note", doc.note]);
    lines.push("");
    line(["Key figures"]);
    line(["Measure", "Value", "Previous period", "Unit"]);
    for (const k of doc.kpis) {
      const isMoney = k.unit === "usd";
      const value = k.unit === "text" ? (k.text ?? k.value) : isMoney ? amount(k.value, doc.currency) : (k.value ?? k.text ?? null);
      line([k.label, value, isMoney ? amount(k.previous, doc.currency) : k.previous, isMoney ? (doc.currency?.code ?? "USD") : (UNIT[k.unit] ?? "")]);
    }
    for (const table of doc.tables) {
      lines.push("");
      line([table.title]);
      csvTable(table, doc, lines);
      rows += table.rows.length;
    }
  }
  return { text: `\uFEFF${lines.join("\r\n")}\r\n`, filename: tableId ? `report-${doc.id}-${tableId}-${day}.csv` : `report-${doc.id}-${day}.csv`, rows };
}

// ---------- the email summary ----------

const LEVEL = { high: "High", medium: "Medium", low: "Low", info: "Note" };
const base = () => (config.publicHost ? `https://${config.publicHost}` : `http://localhost:${config.port}`);
export const reportLink = (id) => `${base()}/?view=reports&section=${encodeURIComponent(id)}`;

/** One table row in words: its first cell, then the others with their column's name. */
function rowText(table, row, doc) {
  const cells = table.columns
    .slice(0, 5)
    .map((c) => [c, cellText(c, row, doc)])
    .filter(([, text]) => text !== "");
  const [first, ...rest] = cells;
  return [first?.[1], ...rest.map(([c, text]) => `${c.label} ${text}`)].filter(Boolean).join(" · ");
}

/** The report as the mailer's blocks: the summary, the key figures, the findings, the first table's top rows and the link. */
export function reportEmail(doc) {
  const from = Date.parse(doc.period.from);
  const to = Date.parse(doc.period.to);
  const first = doc.tables.find((t) => t.rows.length);
  const facts = doc.kpis.map((k) => [k.label, `${kpiText(k, doc.currency)}${k.previous != null ? ` (was ${valueText(k.previous, k.unit, doc.currency)})` : ""}`]);
  return {
    subject: `${doc.title} · ${doc.period.label}`,
    heading: doc.title,
    subheading: doc.period.id === "custom" ? `${doc.period.label} (${doc.timeZone})` : `${doc.period.label} · ${dateTime(from, doc.timeZone)} to ${dateTime(to, doc.timeZone)} (${doc.timeZone})`,
    blocks: [
      doc.summary ? { type: "paragraph", text: doc.summary } : null,
      doc.degraded ? { type: "callout", tone: "warn", title: "Not complete", text: doc.degraded } : null,
      facts.length ? { type: "facts", rows: facts } : null,
      doc.findings.length ? { type: "list", title: "Findings", items: doc.findings.slice(0, 10).map((f) => `${LEVEL[f.level] ?? f.level}: ${f.title}${f.detail ? `. ${f.detail}` : ""}`) } : null,
      first ? { type: "list", title: first.title, items: first.rows.slice(0, 5).map((row) => rowText(first, row, doc)) } : null,
      doc.note ? { type: "paragraph", text: doc.note } : null,
      { type: "paragraph", text: `Open the whole report: ${reportLink(doc.id)}` },
    ].filter(Boolean),
  };
}

// ---------- recipients and sending ----------

/**
 * Who gets a report: 1 to 20 of { kind: "person", ref, name, email } (a person the people search found) and
 * { kind: "email", email }. Each is checked; the same person or address twice counts once.
 */
export function cleanRecipients(input) {
  if (!Array.isArray(input) || !input.length) throw bad("Choose who gets the report: people or email addresses");
  if (input.length > MAX_RECIPIENTS) throw bad(`A report goes to ${MAX_RECIPIENTS} recipients at most`);
  const out = [];
  const seen = new Set();
  const errors = [];
  for (const r of input) {
    if (r?.kind === "person") {
      const ref = clip(r.ref, 130);
      const email = clip(r.email, 254) || null;
      if (!REF.test(ref)) errors.push("A person: choose them from the people search");
      else if (email && !EMAIL.test(email)) errors.push(`Not an email address: ${clip(email, 60)}`);
      else if (!seen.has(`ref:${ref}`)) {
        seen.add(`ref:${ref}`);
        out.push({ kind: "person", ref, name: clip(r.name, 120) || ref, email });
      }
    } else if (r?.kind === "email") {
      const email = clip(r.email, 254);
      if (!EMAIL.test(email)) errors.push(`Not an email address: ${clip(email, 60) || "(empty)"}`);
      else if (!seen.has(`email:${email.toLowerCase()}`)) {
        seen.add(`email:${email.toLowerCase()}`);
        out.push({ kind: "email", email });
      }
    } else errors.push("Each recipient is a person or an email address");
  }
  if (errors.length) throw Object.assign(bad([...new Set(errors)].slice(0, 3).join(" · ")), { errors: [...new Set(errors)] });
  return out;
}

/** A recipient as the mailer addresses them: a person by their current address (the directory's, else the one given). */
async function addressOf(r) {
  if (r.kind === "email") return { name: r.email, email: r.email, realEmail: r.email, key: null, role: null };
  let person = null;
  try {
    const { personOf } = await import("../human-loop.js");
    person = personOf(r.ref);
  } catch (error) {
    logOnce(`person|${error.message}`, `[reports] a recipient could not be looked up: ${error.message}`);
  }
  const email = person?.realEmail || person?.email || r.email || null;
  return { name: person?.name ?? r.name, email, realEmail: email, key: person?.contactKey ?? null, role: person?.role ?? null };
}

/** How a report reaches a person (the tests replace `send`): { ok, detail }. */
export const delivery = {
  send: null,
};

async function sendByMail(person, mail) {
  if (!person.email) return { ok: false, detail: "No email address on file" };
  const { mailer } = await import("../mailer.js");
  if (!mailer.ready) return { ok: false, detail: "No sending mailbox is set up (Admin › Communications)" };
  const e = await mailer.send({ agentKey: AGENTS.it ? "it" : null, to: { key: person.key, name: person.name, role: person.role, email: person.email, realEmail: person.realEmail }, kind: "report", ...mail });
  const ok = ["sent", "queued"].includes(e?.status);
  return { ok, detail: ok ? `Emailed ${e.deliveredTo}${e.status === "queued" ? " (in the outbox)" : ""}` : (e?.reason ?? `Not sent (${e?.status ?? "no record"})`) };
}

/**
 * Emails a report's summary: `input` is { period, from, to, recipients }. Returns { sent: [{ to, ok, detail }], doc }.
 * `send(person, mail)` replaces the mailer; `record: false` leaves the audit entry to the caller (the scheduler).
 */
export async function sendReport(id, input = {}, identity = null, { now = Date.now(), send = null, by = null, record = true } = {}) {
  const recipients = cleanRecipients(input?.recipients);
  const doc = await runReport(id, input, { identity, now, by });
  const mail = reportEmail(doc);
  const deliver = send ?? delivery.send ?? sendByMail;
  const people = [];
  const seen = new Set();
  for (const r of recipients) {
    const person = await addressOf(r);
    const key = person.email ? person.email.toLowerCase() : `name:${person.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    people.push(person);
  }
  const sent = [];
  for (const person of people) {
    let result;
    try {
      result = await deliver(person, mail);
    } catch (error) {
      result = { ok: false, detail: clip(error.message, 200) };
    }
    sent.push({ to: person.name === person.email || !person.email ? (person.email ?? person.name) : `${person.name} <${person.email}>`, ok: Boolean(result?.ok), detail: result?.detail ?? null });
  }
  if (record) {
    const delivered = sent.filter((s) => s.ok).length;
    auditLog.record({ category: "data", action: `Sent the ${doc.title} report`, outcome: sent.length && delivered === sent.length ? "success" : "failure", severity: "medium", actor: identity ?? undefined, target: `Reports › ${doc.title}`, detail: `${doc.period.label} · ${delivered} of ${sent.length} delivered`, source: "reports", data: { reportId: doc.id, period: doc.period.id, from: doc.period.from, to: doc.period.to, recipients: sent.map((s) => s.to) } });
  }
  return { sent, doc };
}
