import crypto from "node:crypto";
import path from "node:path";
import { auditLog } from "./audit-log.js";
import { chatJson } from "./azure.js";
import { config } from "./config.js";
import { wordingNote } from "./vocabulary.js";
import { hotelToday } from "./crm.js";
import { fabric, kqlErrorText } from "./fabric.js";
import { HOTEL_UTC_OFFSET_H, TABLES, TIMELINE } from "./fabric-schema.js";
import { COUNTRY, hasPrevious, headerFor, PERIODS, periodOf, REPORTS, runKql, runReport } from "./fabric-reports.js";
import { INVENTORY, TOTAL_ROOMS } from "./inventory.js";
import { capped, readOnlyProblem } from "./kql-guard.js";
import { MODEL_COST_PER_TASK, RATES } from "./mission-value.js";
import { readJson, writeQueue } from "./store.js";

/**
 * AI on top of the Fabric reports: a narrative grounded in a report's own numbers (every figure it quotes is checked
 * against the data), a report built from a request in plain words (the AI plans the visuals and writes read-only KQL
 * that passes server/kql-guard.js, grounded in the Eventhouse's live schema and the hotel's facts; every query runs
 * before the report is shown, failing ones get up to two repairs and what still fails is left out), refined by
 * follow-ups and saved to "My reports" (data/fabric-reports.json), which run again on fresh data for any period. Each
 * build, save, change, deletion and run of a saved report is in the audit log (category "data").
 */

const SAVED_FILE = path.join(import.meta.dirname, "..", "data", "fabric-reports.json");
const saveFile = writeQueue(SAVED_FILE, "fabric-reports");
const MAX_SAVED = 50;
const AI_ROWS = 500;
const CACHE_MS = 5 * 60_000;
const TYPES = ["line", "area", "column", "bar", "stacked", "combo", "donut", "table", "heatmap"];
const FORMATS = ["int", "num", "num1", "num2", "qar", "qar2", "pct", "pct2", "csat", "minutes", "hours", "days", "duration", "ms", "x", "celsius"];
const NUMERIC = new Set(["int", "long", "real", "decimal", "double"]);
const ADDITIVE = new Set(["int", "qar", "qar2", null, undefined, "num"]);
const BARS = new Set(["column", "stacked", "area", "bar", "donut"]);
const RATE_LIKE = /\b(nps|csat|score|rate|ratio|share|pct|percent|avg|average|adr|revpar|occupancy|median|p50|p90|p95|latency|index|per)\b/i;
const words = (text) => String(text).replace(/([a-z0-9])([A-Z])/g, "$1 $2");
// Columns whose values the AI is shown (read from the data, so the queries use the real words).
const ENUMS = {
  HotelPostings: ["Kind", "Category", "Outlet", "PostedBy", "Channel"],
  HotelProcurement: ["Kind", "Category", "Status", "HandledBy", "MatchResult"],
  HotelFeedback: ["SurveyChannel", "BookingChannel", "Sentiment", "NpsGroup", "Tier", "RoomType"],
  HotelHousekeeping: ["TaskType", "Trigger", "Inspection", "Priority", "RoomType"],
  HotelWorkforce: ["Department", "Shift"],
  HotelAiUsage: ["Service", "Model"],
  HotelMissions: ["Type", "Status", "Lead", "Trigger"],
  HotelConversations: ["Channel", "Sentiment", "Outcome", "Language", "Agent"],
  HotelCheckIns: ["Method", "Result", "Tier", "Reason"],
  HotelBookings: ["Event", "Channel", "RatePlan", "RoomType", "Tier"],
  HotelDetections: ["Category", "Severity", "State"],
  HotelDecisions: ["Mode", "Trigger", "Category", "Agent"],
  HotelIntegration: ["Service"],
  HotelMessages: ["Channel", "Direction", "Agent"],
};
// Report queries the AI is shown as patterns that work on this Eventhouse (report id, visual id).
const EXAMPLES = [
  ["revenue-value", "mix"],
  ["gm-brief", "occupancy"],
  ["channels", "arrivals"],
  ["satisfaction", "themes"],
  ["housekeeping", "turnaround"],
  ["conversations", "hours"],
  ["procurement", "suppliers"],
];

const unavailable = () => Object.assign(new Error("Microsoft Fabric is not connected to this app"), { status: 503 });
const str = (v, max) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const ident = (v) => (typeof v === "string" && /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(v.trim()) ? v.trim() : null);
const list = (v) => (Array.isArray(v) ? v : v == null || v === "" ? [] : [v]);
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

// ---------------- formatting the data for the AI ----------------

const dayText = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? String(iso) : d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
};

/** A value as the report shows it (QAR, %, minutes…). */
export function show(v, format) {
  if (v == null || v === "") return null;
  if (typeof v !== "number") return typeof v === "string" && /^\d{4}-\d{2}-\d{2}T/.test(v) ? dayText(v) : String(v);
  const n = (digits) => v.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: 0 });
  switch (format) {
    case "qar":
      return `QAR ${n(0)}`;
    case "qar2":
      return `QAR ${n(2)}`;
    case "pct":
      return `${n(1)}%`;
    case "pct2":
      return `${n(2)}%`;
    case "csat":
      return `${n(2)} out of 5`;
    case "num1":
      return n(1);
    case "num2":
      return n(2);
    case "minutes":
      return `${n(1)} min`;
    case "hours":
      return `${n(2)} h`;
    case "days":
      return `${n(1)} days`;
    case "duration":
      return `${n(0)} s`;
    case "ms":
      return `${n(0)} ms`;
    case "x":
      return `${n(1)}x`;
    case "celsius":
      return `${n(1)} °C`;
    case "int":
      return n(0);
    default:
      return Math.abs(v) >= 100 ? n(0) : n(2);
  }
}

/** The figures of one visual for the AI (series as statistics, categories as rows), and every number they contain. */
function compactVisual(v, nums) {
  const columns = v.columns ?? [];
  const rows = v.rows ?? [];
  const typeOf = Object.fromEntries(columns.map((c) => [c.name, c.type]));
  // A visual's format is its measures' (a weekday number or a year is not money); tables apply it to every number.
  const measures = new Set([...list(v.y), ...list(v.bars), ...list(v.lines), v.long?.value, v.value].filter(Boolean));
  const fmt = (c) => v.formats?.[c] ?? (!measures.size || measures.has(c) ? (v.format ?? null) : null);
  const label = (c) => v.labels?.[c] ?? c;
  const numeric = columns.filter((c) => NUMERIC.has(c.type)).map((c) => c.name);
  const add = (x) => Number.isFinite(x) && nums.push(x);
  // A total only for amounts drawn as bars or areas (revenue, counts), never for rates, scores or averages.
  const summable = (c) => ADDITIVE.has(fmt(c)) && (BARS.has(v.type) || list(v.bars).includes(c)) && !RATE_LIKE.test(words(`${c} ${label(c)}`));
  for (const row of rows) for (const c of numeric) add(Number(row[c]));
  // Figures inside text cells ("91% confidence") and the title ("Top 10 ...") may be quoted too.
  for (const f of figuresIn(v.title ?? "")) add(f.value);
  for (const row of rows.slice(0, 15)) for (const c of columns) if (!NUMERIC.has(c.type) && typeof row[c.name] === "string") for (const f of figuresIn(row[c.name])) add(f.value);
  if (!rows.length) return { title: v.title, note: v.empty ?? "no rows in this period" };

  if (v.type === "heatmap" && v.value) {
    const top = [...rows].sort((a, b) => b[v.value] - a[v.value]).slice(0, 5);
    const total = rows.reduce((s, r) => s + (Number(r[v.value]) || 0), 0);
    add(total);
    const where = (r) => `${v.yAxis === "Weekday" ? (WEEKDAYS[r.Weekday] ?? r.Weekday) : `${label(v.yAxis)} ${r[v.yAxis]}`}, ${v.x === "Hour" ? `${String(r.Hour).padStart(2, "0")}:00` : `${label(v.x)} ${r[v.x]}`}`;
    return { title: v.title, total: show(total, fmt(v.value)), busiest: top.map((r) => `${where(r)}: ${show(r[v.value], fmt(v.value))}`) };
  }

  if (v.long?.series && v.long?.value) {
    const { series, value } = v.long;
    const totals = new Map();
    for (const r of rows) totals.set(r[series], (totals.get(r[series]) ?? 0) + (Number(r[value]) || 0));
    const all = [...totals.values()].reduce((s, x) => s + x, 0);
    const additive = summable(value);
    const out = [...totals.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([name, total]) => {
      add(total);
      const share = all ? (100 * total) / all : null;
      add(share);
      return additive ? `${name}: ${show(total, fmt(value))} (${share?.toFixed(1)}% of the total)` : `${name}: ${show(total / Math.max(1, rows.filter((r) => r[series] === name).length), fmt(value))} on average`;
    });
    if (additive) add(all);
    return { title: v.title, [additive ? "total" : "series"]: additive ? show(all, fmt(value)) : undefined, bySeries: out };
  }

  const x = v.x && typeOf[v.x] ? v.x : columns.find((c) => !NUMERIC.has(c.type))?.name;
  const ys = (list(v.y).length ? list(v.y) : [...list(v.bars), ...list(v.lines)]).filter((c) => numeric.includes(c));
  const values = ys.length ? ys : numeric.filter((c) => c !== x).slice(0, 4);
  if (x && typeOf[x] === "datetime" && rows.length > 14) {
    const stats = {};
    for (const c of values) {
      const series = rows.map((r) => ({ at: r[x], v: Number(r[c]) })).filter((p) => Number.isFinite(p.v));
      if (!series.length) continue;
      const total = series.reduce((s, p) => s + p.v, 0);
      const min = series.reduce((m, p) => (p.v < m.v ? p : m));
      const max = series.reduce((m, p) => (p.v > m.v ? p : m));
      const avg = total / series.length;
      [total, avg, min.v, max.v, series[0].v, series.at(-1).v].forEach(add);
      stats[label(c)] = { ...(summable(c) ? { total: show(total, fmt(c)) } : {}), average: show(avg, fmt(c)), lowest: `${show(min.v, fmt(c))} (${dayText(min.at)})`, highest: `${show(max.v, fmt(c))} (${dayText(max.at)})`, first: show(series[0].v, fmt(c)), last: show(series.at(-1).v, fmt(c)) };
    }
    return { title: v.title, points: rows.length, from: dayText(rows[0][x]), to: dayText(rows.at(-1)[x]), series: stats };
  }

  const shown = rows.slice(0, 15).map((r) => {
    const out = {};
    for (const c of columns.map((c) => c.name)) out[label(c)] = show(r[c], fmt(c));
    return out;
  });
  if (values.length === 1 && ["bar", "donut", "column"].includes(v.type)) {
    const c = values[0];
    const all = rows.reduce((s, r) => s + (Number(r[c]) || 0), 0);
    if (all > 0 && ADDITIVE.has(fmt(c))) {
      add(all);
      rows.slice(0, 15).forEach((r, i) => {
        const share = (100 * (Number(r[c]) || 0)) / all;
        add(share);
        shown[i].share = `${share.toFixed(1)}%`;
      });
    }
  }
  return { title: v.title, rows: shown, ...(rows.length > 15 ? { more: `${rows.length - 15} more rows not shown` } : {}) };
}

/** A report's numbers for the AI (tiles with the previous period, visuals compacted) and the figures to check against. */
function factsOf(report) {
  const nums = [];
  const add = (x) => Number.isFinite(x) && nums.push(x);
  const tiles = report.kpis.tiles
    .filter((t) => t.value != null)
    .map((t) => {
      add(t.value);
      add(t.prev);
      for (const f of figuresIn(t.label)) add(f.value);
      if (t.delta != null) add(t.delta * 100);
      if (t.prev != null) add(t.value - t.prev);
      if (t.sub?.value != null) add(t.sub.value);
      return {
        name: t.label,
        value: show(t.value, t.format),
        ...(t.prev != null ? { [report.compare === "average" ? "periodAverage" : "previousPeriod"]: show(t.prev, t.format) } : {}),
        ...(t.delta != null ? { change: `${t.delta >= 0 ? "+" : ""}${(t.delta * 100).toFixed(1)}%` } : {}),
        ...(t.better === "down" ? { lowerIsBetter: true } : {}),
        ...(t.sub?.value != null ? { compare: `${show(t.sub.value, t.sub.format)} ${t.sub.label}` } : {}),
        ...(t.hint ? { note: t.hint } : {}),
      };
    });
  const visuals = report.visuals.filter((v) => !v.error).map((v) => compactVisual(v, nums));
  const comparedWith = report.compare === "average" ? "yesterday against the period's daily average" : report.compare === "none" ? "nothing: the record holds 90 days, so there is no earlier period" : `the ${report.period.days} days before`;
  return { facts: { report: report.title, audience: report.audience, period: `${report.period.days} days, ${report.period.from} to ${report.period.to}`, comparedWith, tiles, visuals }, nums };
}

// ---------------- grounding: every figure the narrative quotes, checked against the data ----------------

const FIGURE = /(QAR\s*)?(?<![\w.])([-+−]?\d{1,3}(?:,\d{3})+(?:\.\d+)?|[-+−]?\d+(?:\.\d+)?)(\s*(?:%|percent|per cent|million|thousand|billion|bn|[kKmM])(?![a-zA-Z]))?/g;
const MONTHS = "(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)";

export function figuresIn(text) {
  const out = [];
  for (const m of text.matchAll(FIGURE)) {
    const [whole, qar, digits, unit = ""] = m;
    const after = text.slice(m.index + whole.length, m.index + whole.length + 6);
    const before = text.slice(Math.max(0, m.index - 5), m.index);
    if (/^(st|nd|rd|th)\b|^:/i.test(after) || before.endsWith(":")) continue;
    // Dates ("12 Sep", "Oct 6") are not figures either.
    if (new RegExp(`^\\s*${MONTHS}`, "i").test(after) || new RegExp(`${MONTHS}\\w*\\s$`, "i").test(before)) continue;
    const value = Number(digits.replace(/,/g, "").replace("−", "-"));
    const u = unit.trim().toLowerCase();
    const mult = u === "k" || u === "thousand" ? 1e3 : u === "m" || u === "million" ? 1e6 : u === "bn" || u === "billion" ? 1e9 : 1;
    const decimals = (digits.split(".")[1] ?? "").length;
    const isPct = u === "%" || u.startsWith("per");
    // Plain small whole numbers, years and the period's own length are not data figures.
    if (!qar && !isPct && mult === 1 && decimals === 0 && Math.abs(value) < 10) continue;
    if (!qar && !isPct && mult === 1 && decimals === 0 && value >= 2000 && value <= 2100) continue;
    if (!qar && !isPct && [7, 30, 90].includes(value) && /^[\s-]*days?\b/i.test(after)) continue;
    out.push({ text: whole.trim(), value: value * mult, tol: 0.5 * 10 ** -decimals * mult });
  }
  return out;
}

/** Which of the figures in `texts` appear in the report's numbers (allowing for the rounding they are written with). */
export function ground(texts, nums) {
  const seen = new Set();
  const figures = [];
  for (const text of texts) {
    for (const f of figuresIn(text)) {
      if (seen.has(f.text)) continue;
      seen.add(f.text);
      const target = Math.abs(f.value);
      const matched = nums.some((n) => {
        const a = Math.abs(n);
        return Math.abs(a - target) <= Math.max(f.tol, a * 0.005) + 1e-9;
      });
      figures.push({ text: f.text, matched });
    }
  }
  return { figures, matched: figures.filter((f) => f.matched).length, total: figures.length };
}

// ---------------- the narrative ----------------

const NARRATIVE_RULES = `Write for a hotel executive: plain English, short sentences, no jargon, no markdown.
Use ONLY figures that appear in the data. You may round them (QAR 13,365,324 can be QAR 13.4 million) and quote the given changes, but never compute new totals, ratios or forecasts. Every highlight, risk and action quotes at least one figure from the data.
Return JSON only: {"headline": "one sentence, the single most important point", "highlights": ["3 to 5 points"], "risks": ["1 to 3 things to watch, or an empty list"], "actions": ["2 or 3 concrete next steps for the team"]}.`;

async function narrate(report) {
  const { facts, nums } = factsOf(report);
  const result = await chatJson(
    [
      { role: "system", content: `You are the analyst of ${config.hotel.name}, a 300-room hotel in Doha whose operations are run with AI agents and recorded in Microsoft Fabric. You summarise one report for its audience (${report.audience}). ${NARRATIVE_RULES}${wordingNote(config.hotel.vocab, config.hotel.name) ? `\n\n${wordingNote(config.hotel.vocab, config.hotel.name)}` : ""}` },
      { role: "user", content: JSON.stringify(facts) },
    ],
    { maxTokens: 4000 },
  );
  const clean = (v, n) => list(v).map((x) => str(x, 400)).filter(Boolean).slice(0, n);
  const out = { headline: str(result?.headline, 300), highlights: clean(result?.highlights, 5), risks: clean(result?.risks, 3), actions: clean(result?.actions, 4) };
  const grounding = ground([out.headline, ...out.highlights, ...out.risks, ...out.actions], nums);
  return {
    ...out,
    grounding,
    sources: { report: report.title, period: report.period, database: report.database, queries: report.visuals.filter((v) => v.source === "kql" && !v.error).length + (report.kpis.kql ? 1 : 0), valueRules: report.visuals.some((v) => v.source === "value") || report.kpis.tiles.some((t) => t.source === "value") },
    model: config.chat.deployment || null,
    at: new Date().toISOString(),
  };
}

const summaries = new Map();
function cachedSummary(key, load, fresh) {
  const hit = summaries.get(key);
  if (!fresh && hit && Date.now() - hit.at < CACHE_MS) return hit.promise;
  const promise = load().catch((error) => {
    summaries.delete(key);
    throw error;
  });
  summaries.set(key, { at: Date.now(), promise });
  return promise;
}

const aiReady = () => {
  if (!fabric.enabled) throw unavailable();
  if (!config.chat.endpoint || !config.chat.deployment) throw Object.assign(new Error("The AI model is not configured (CHAT_DEPLOYMENT)"), { status: 503 });
};

/** "Summarize with AI" on a catalogue report. */
export function summarizeReport(id, days, { fresh = false } = {}) {
  aiReady();
  const n = PERIODS.includes(Number(days)) ? Number(days) : 30;
  return cachedSummary(`${id}|${n}|${hotelToday()}`, async () => narrate(await runReport(id, n)), fresh);
}

// ---------------- the report builder ----------------

/** The timeline functions the Eventhouse has, with their columns (not the value events, which the value ledger reads, nor
 * the asset health, which only has today's rows). */
const AI_SKIP = new Set(["HotelValue", "HotelFleet"]);
const SCHEMA_MS = 30 * 60_000;
const REPAIR_ROUNDS = 2;
const OFF = HOTEL_UTC_OFFSET_H;
const NO_ROWS = "The query ran but returned no rows for the period";
const UNRESOLVED = /Failed to resolve (?:[a-z ]+ )?expression named '([^']+)'/i;
const functionsIn = (kql) => [...new Set([...String(kql).matchAll(/\b(Hotel[A-Za-z]+)\s*\(\s*\)/g)].map((m) => m[1]))];
const kqlText = (s) => `"${String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/** The functions as the code defines their tables (when the Eventhouse cannot be asked). */
function codeSchema() {
  return Object.entries(TIMELINE)
    .filter(([fn, table]) => fabric.has(table) && !AI_SKIP.has(fn))
    .map(([fn, table]) => ({ fn, table, columns: TABLES[table].columns.filter(([name, , added]) => !added || fabric.hasColumn(table, name)).map(([name, type]) => ({ name, type })) }));
}

/** The functions as the Eventhouse has them now: `.show functions` says which exist, getschema gives their exact columns. */
async function readSchema() {
  const shown = await fabric.mgmt(".show functions | project Name", { timeoutMs: 20_000 }).catch(() => null);
  const exists = shown?.length ? new Set(shown.map((r) => r.Name)) : null;
  const wanted = Object.entries(TIMELINE).filter(([fn, table]) => !AI_SKIP.has(fn) && (exists ? exists.has(fn) : fabric.has(table)));
  const result = await runKql(`union ${wanted.map(([fn]) => `(${fn}() | getschema | project Fn = "${fn}", Column = ColumnName, Type = ColumnType, Ordinal = ColumnOrdinal)`).join(",\n")}`, { timeoutSec: 25 });
  const byFn = new Map();
  for (const r of [...result.rows].sort((a, b) => a.Ordinal - b.Ordinal)) byFn.set(r.Fn, [...(byFn.get(r.Fn) ?? []), { name: r.Column, type: r.Type }]);
  if (!byFn.size) throw new Error("getschema returned no columns");
  return wanted.filter(([fn]) => byFn.has(fn)).map(([fn, table]) => ({ fn, table, columns: byFn.get(fn) }));
}

let schemaCache = { at: 0, promise: null };
/** The functions the AI may use with their exact columns and types: read live, kept half an hour. */
function liveSchema() {
  if (schemaCache.promise && Date.now() - schemaCache.at < SCHEMA_MS) return schemaCache.promise;
  const entry = { at: Date.now(), promise: null };
  entry.promise = readSchema().catch((error) => {
    console.warn("[fabric-ai] could not read the live schema (using the code's definitions):", kqlErrorText(error).slice(0, 200));
    entry.at = Date.now() - SCHEMA_MS + 60_000;
    return codeSchema();
  });
  schemaCache = entry;
  return entry.promise;
}

const columnsText = (s) => s.columns.map((c) => `${c.name}:${c.type}`).join(", ");
function schemaText(schema) {
  return schema
    .map((s) => {
      const t = TABLES[s.table];
      const when = t.time === "Date" ? "the hotel date at 00:00 UTC: Date >= _dStart and Date < _dEnd" : "UTC: Timestamp >= _start and Timestamp < _end";
      return `${s.fn}(): ${t.doc}\n  time column: ${t.time} (${when})\n  columns: ${columnsText(s)}`;
    })
    .join("\n");
}

/** The rooms of each type and in all, as KQL the AI's queries run after (vacancy by room type needs them). */
const roomsLet = () => `let _rooms = datatable(RoomType: string, Rooms: int) [${Object.entries(INVENTORY).map(([type, t]) => `${kqlText(type)}, ${t.rooms}`).join(", ")}];\nlet _totalRooms = ${TOTAL_ROOMS};`;
const aiHeader = (days) => `${headerFor(days, { agents: true })}\n${roomsLet()}`;

/** What the AI must know about the hotel to compute measures that are not columns. */
function hotelFacts() {
  const types = Object.entries(INVENTORY).map(([type, t]) => `${type} ${t.rooms}`).join(", ");
  const money = (n) => n.toFixed(2);
  return `Hotel facts (numbers, not columns):
- ${TOTAL_ROOMS} rooms (_totalRooms): ${types} (_rooms; RoomType values are written exactly like this).
- Hotel time is UTC+${OFF} (Doha, no daylight saving). Timestamps are UTC: a row's hotel date is startofday(Timestamp + ${OFF}h), its hotel hour hourofday(Timestamp + ${OFF}h).
- HotelDayStart() is the start of today in hotel time, as a UTC instant. HistoryShift() moves the stored 90-day history forward so it always ends yesterday; every Hotel*() function applies it already, so never use HistoryShift() yourself.
- The record holds 90 complete days up to yesterday plus today's live rows. A period (_start to _end) is complete days, so today is never in it. "This week" means the last 7 days, "this month" or "last month" the last 30.

Measures to compute (they are not columns: never invent a column for them):
- HotelKpis() has one row per hotel night; RoomsSold = rooms occupied that night. Vacant rooms = _totalRooms - RoomsSold; occupancy % = 100.0 * RoomsSold / _totalRooms (= OccupancyPct).
- ADR = RoomRevenueQar / RoomsSold; RevPAR = RoomRevenueQar / _totalRooms. Over several nights: ADR = sum(RoomRevenueQar) / sum(RoomsSold), RevPAR = sum(RoomRevenueQar) / (_totalRooms * nights), occupancy = 100.0 * sum(RoomsSold) / (_totalRooms * nights); never average daily percentages or rates.
- Rooms sold by room type: HotelPostings() where Kind == "charge" and Category == "Room": sum(Postings) is the room nights, by RoomType and Night = startofday(Timestamp + ${OFF}h) (the night audit; each night they add up to HotelKpis().RoomsSold). A type's vacant rooms = its Rooms (lookup _rooms on RoomType) minus its room nights; its occupancy = 100.0 * room nights / (Rooms * nights).
- Revenue = HotelPostings() where Kind == "charge" (AmountQar), by Category or Outlet; payments (Kind == "payment") settle charges and are not revenue.
- Bookings and stays: HotelBookings() has one row per change to a booking; count stays and their value with Event == "created" (TotalQar = the stay's value, with Nights, Channel, RatePlan, RoomType, Tier, Nationality), by arrival date: CheckIn >= _dStart and CheckIn < _dEnd. HotelPostings() rows are aggregates (Postings = how many postings a row stands for; BookingRef is often empty): never count stays or bookings from them.
- AI cost (the value rules): QAR ${money(RATES.aiCostPerCallMinute)} a minute of voice (HotelConversations() DurationSec / 60, channels other than "whatsapp" and "sms") plus QAR ${money(MODEL_COST_PER_TASK)} per conversation or mission (model work). HotelAiUsage().CostQar is the same cost by service and model; it has no agent.
- Value (the value rules): staff time returned at QAR ${money(RATES.staffRatePerHour / 60)} a minute (QAR ${RATES.staffRatePerHour} an hour): HotelMissions().StaffMinutes, and ${RATES.minutesPerConversation} minutes per guest conversation (Channel != "agent"); revenue the agents booked = HotelPostings() charges where PostedBy == "AI agent"; HotelDecisions().ValueQar for the signals they acted on.
- Agents: HotelMissions().Lead, HotelPostings().Agent, HotelDecisions().Agent, HotelProcurement().Agent and HotelConversations().AgentKey hold the agent's key (_agent(key) gives its name); HotelConversations().Agent is already the name. To combine sources per agent, summarize each one by the key, union them, then summarize again.
- NPS = 100.0 * (countif(NpsGroup == "Promoter") - countif(NpsGroup == "Detractor")) / count() over HotelFeedback(); Csat is 1 to 5.
- HotelDetections() has one row per state change (State open → in_progress → scheduled → resolved); every incident starts with an "open" row and a DetectionId can repeat for later incidents, so count incidents with countif(State == "open"). The agents' response time is from an "open" row to the next "in_progress" row of the same DetectionId (order by DetectionId, Timestamp | serialize | prev()). HotelDecisions().SignalId is not a DetectionId.
- Themes (HotelFeedback) and Topics (HotelConversations) are dynamic arrays: mv-expand Theme = Themes to typeof(string) before grouping. Complaints = the themes of feedback with Sentiment == "negative".`;
}

let enumCache = { at: 0, text: "" };
/** The values of the categorical columns, from the last 30 days (cached half an hour; empty if it cannot be read). */
export async function enumText() {
  if (enumCache.text && Date.now() - enumCache.at < 30 * 60_000) return enumCache.text;
  const parts = [];
  for (const [fn, columns] of Object.entries(ENUMS)) {
    const table = TIMELINE[fn];
    if (!table || !fabric.has(table)) continue;
    const names = TABLES[table].columns.map(([n]) => n);
    for (const c of columns.filter((x) => names.includes(x))) parts.push(`(${fn}() | where ${TABLES[table].time} > HotelDayStart() - 30d | summarize V = make_set(${c}, 30) | extend F = "${fn}", C = "${c}")`);
  }
  // The dynamic arrays' values (feedback themes, conversation topics), one element at a time.
  for (const [fn, c] of [["HotelFeedback", "Themes"], ["HotelConversations", "Topics"]]) {
    const table = TIMELINE[fn];
    if (fabric.has(table) && TABLES[table].columns.some(([n]) => n === c)) parts.push(`(${fn}() | where ${TABLES[table].time} > HotelDayStart() - 30d | mv-expand X = ${c} to typeof(string) | summarize V = make_set(X, 30) | extend F = "${fn}", C = "${c} (array)")`);
  }
  try {
    const rows = await runKql(`union ${parts.join(",\n")}`, { timeoutSec: 25 });
    const text = rows.rows
      .map((r) => ({ ...r, V: typeof r.V === "string" ? JSON.parse(r.V) : r.V }))
      .filter((r) => Array.isArray(r.V) && r.V.length)
      .map((r) => `${r.F}().${r.C}: ${r.V.map((x) => JSON.stringify(x)).join(", ")}`)
      .join("\n");
    enumCache = { at: Date.now(), text };
    return text;
  } catch (error) {
    console.warn("[fabric-ai] could not read the column values:", kqlErrorText(error).slice(0, 200));
    return "";
  }
}

function examplesText() {
  return EXAMPLES.map(([rid, vid]) => {
    const v = REPORTS.find((r) => r.id === rid)?.visuals.find((x) => x.id === vid);
    return v?.kql ? `// ${v.title} (${v.type})\n${v.kql}` : "";
  })
    .filter(Boolean)
    .join("\n\n");
}

async function plannerPrompt(schema) {
  return `You build reports for ${config.hotel.name}, a ${TOTAL_ROOMS}-room hotel in Doha run with AI agents, from its Microsoft Fabric Eventhouse. You write Kusto Query Language (KQL).

Every query you write is run after these lines, which define the reporting period (do not redefine them):
let _start = ...;   // start of the period, UTC instant (the hotel's midnight); use with Timestamp columns
let _end = ...;     // end of the period (start of today, hotel time); the period is the complete days before today
let _prevStart = ...; // start of the period before, for comparisons (Timestamp columns)
let _dStart = ...; let _dEnd = ...; let _dPrev = ...; // the same, as hotel dates at 00:00 UTC, for HotelKpis().Date and HotelBookings().CheckIn
let _grain = ...;   // 1d, or 7d for 90-day periods: bin(Timestamp + ${OFF}h, _grain) for daily or weekly series
let _agent = (k: string) {...}; // the AI agent's display name from its key (Lead, Agent, AgentKey columns)
${roomsLet()}

The functions, with every column they have (use only these; each returns its table's history up to yesterday plus today's live rows):
${schemaText(schema)}

${hotelFacts()}

Values found in the categorical columns:
${await enumText()}

Queries that work (patterns to follow):
// KPI row with the previous period (one row: each tile's column and <column>_prev)
HotelPostings()
| where Timestamp >= _prevStart and Timestamp < _end and Kind == "charge"
| summarize Revenue = sumif(AmountQar, Timestamp >= _start), Revenue_prev = sumif(AmountQar, Timestamp < _start), Spa = sumif(AmountQar, Timestamp >= _start and Category == "Spa"), Spa_prev = sumif(AmountQar, Timestamp < _start and Category == "Spa")

// Vacant rooms per night (a measure computed from columns, then a ratio in a second extend)
HotelKpis()
| where Date >= _dStart and Date < _dEnd
| extend Vacant = _totalRooms - RoomsSold
| extend VacantPct = round(100.0 * Vacant / _totalRooms, 1)
| project Night = Date, Vacant, VacantPct, RoomsSold
| order by Night asc

${examplesText()}

Rules:
- Use only the functions and columns listed above, spelled exactly (names are case-sensitive). A measure that is not a column is computed from columns (see the measures above).
- In one extend, project or summarize, a new column cannot use another new column of the same operator: compute it in a following | extend (summarize A = sum(x), B = sum(y) | extend Share = 100.0 * A / B).
- String comparisons with == are case-sensitive: use the values exactly as listed.
- A tile shows one number (a count, an amount, a percentage): a name such as the best channel or the top outlet belongs in a visual, never in a tile.
- Read-only KQL only: no control commands (starting with a dot), no set statements, no evaluate plugins, no external data, no cluster() or database(), no render. One query per visual (let statements first are fine).
- Always limit to the period (where Timestamp >= _start and Timestamp < _end, or Date >= _dStart and Date < _dEnd for HotelKpis()).
- Always aggregate (summarize, top, count) to at most 200 rows. Daily or weekly series: bin(Timestamp + ${OFF}h, _grain) as Day, ordered by Day.
- Money is QAR. Guest conversations exclude Channel == "agent". Revenue is HotelPostings() with Kind == "charge". Occupancy, ADR and RevPAR come from HotelKpis().
- Days of the week: toint(dayofweek(Timestamp + ${OFF}h) / 1d), 0 = Sunday to 6 = Saturday.
- Give columns short readable names (no spaces), round decimals.
- Columns in different units (money, counts, percentages) never share an axis: use a combo (bars and lines) or separate visuals.

Visual types and the fields each needs (column names from the query):
- line, area, column: x (a date or category column), y (1 to 4 numeric columns)
- bar: x (a category), y (numeric columns); horizontal bars
- stacked: x, and either long {"series": category column, "value": numeric column} or y (2 to 6 numeric columns)
- combo: x, bars (numeric columns as bars), lines (numeric columns as lines, second axis)
- donut: x (category), y (one numeric column), at most 8 rows
- table: any columns
- heatmap: x (e.g. Hour), yAxis (e.g. Weekday 0-6 = Sunday-Saturday), value (numeric)
Formats: ${FORMATS.join(", ")} (qar money, pct a percentage 0-100, csat 1-5, minutes, hours, days, duration in seconds).

Return JSON only:
{"title": "...", "description": "one or two sentences: what the report shows and for whom", "days": 7 | 30 | 90 | null (the period the request names: this week = 7, a month or 30 days = 30, a quarter or 90 days = 90; null when it names none),
 "kpis": {"kql": "one query returning ONE row; for each tile a column, and optionally <column>_prev for the previous period", "tiles": [{"key": "column", "label": "...", "format": "...", "better": "up" | "down" | "neutral"}]},
 "visuals": [{"id": "short-id", "title": "...", "type": "...", "kql": "...", "x": "...", "y": ["..."], "long": null, "bars": null, "lines": null, "yAxis": null, "value": null, "format": "...", "formats": {"Column": "format"}, "span": 1 or 2}]}
Use 3 to 6 tiles and 2 to 6 visuals; span 2 for wide time series and tables.`;
}

function sanitizeSpec(raw) {
  const fmt = (f) => (FORMATS.includes(f) ? f : null);
  const kpis = raw?.kpis && typeof raw.kpis === "object" && raw.kpis.kql
    ? {
        kql: stripRender(String(raw.kpis.kql)).slice(0, 6000),
        tiles: list(raw.kpis.tiles)
          .slice(0, 8)
          .map((t) => ({ key: ident(t?.key ?? t?.column), label: str(t?.label ?? t?.key, 60), format: fmt(t?.format) ?? "num", better: ["up", "down", "neutral"].includes(t?.better) ? t.better : "up" }))
          .filter((t) => t.key),
      }
    : null;
  const visuals = list(raw?.visuals)
    .slice(0, 8)
    .map((v, i) => ({
      id: (ident(String(v?.id ?? "").replace(/-/g, "_")) ?? `v${i + 1}`).replace(/_/g, "-"),
      title: str(v?.title, 90) || `Visual ${i + 1}`,
      type: TYPES.includes(v?.type) ? v.type : "table",
      kql: stripRender(String(v?.kql ?? "")).slice(0, 6000),
      x: ident(v?.x),
      y: list(v?.y).map(ident).filter(Boolean).slice(0, 6),
      long: v?.long && ident(v.long.series) && ident(v.long.value) ? { series: ident(v.long.series), value: ident(v.long.value) } : null,
      bars: list(v?.bars).map(ident).filter(Boolean).slice(0, 4),
      lines: list(v?.lines).map(ident).filter(Boolean).slice(0, 4),
      yAxis: ident(v?.yAxis),
      value: ident(v?.value),
      format: fmt(v?.format),
      formats: Object.fromEntries(Object.entries(v?.formats && typeof v.formats === "object" ? v.formats : {}).filter(([k, f]) => ident(k) && fmt(f)).slice(0, 12)),
      span: Number(v?.span) === 2 ? 2 : 1,
    }))
    .filter((v) => v.kql);
  // Unique ids.
  const seen = new Set();
  for (const v of visuals) {
    while (seen.has(v.id)) v.id = `${v.id}-2`;
    seen.add(v.id);
  }
  return { title: str(raw?.title, 90) || "My report", description: str(raw?.description, 400), kpis, visuals };
}

const stripRender = (kql) => kql.replace(/\|\s*render\b[\s\S]*$/i, "").trim().replace(/;\s*$/, "");

/** The visual's fields checked against the columns the query returned (an unusable chart falls back to a table). */
function fitFields(v, columns) {
  const names = columns.map((c) => c.name);
  const typeOf = Object.fromEntries(columns.map((c) => [c.name, c.type]));
  const numeric = names.filter((n) => NUMERIC.has(typeOf[n]));
  const has = (c) => c && names.includes(c);
  const out = { ...v, y: v.y.filter((c) => numeric.includes(c)), bars: v.bars.filter((c) => numeric.includes(c)), lines: v.lines.filter((c) => numeric.includes(c)) };
  if (out.type === "table") return out;
  if (out.type === "heatmap") return has(out.x) && has(out.yAxis) && numeric.includes(out.value) ? out : { ...out, type: "table" };
  if (!has(out.x)) out.x = names.find((n) => typeOf[n] === "datetime") ?? names.find((n) => !NUMERIC.has(typeOf[n])) ?? null;
  if (!out.x) return { ...out, type: "table" };
  if (out.type === "stacked" && out.long && !(has(out.long.series) && numeric.includes(out.long.value))) out.long = null;
  if (out.type === "combo" && !out.bars.length && !out.lines.length) {
    const rest = numeric.filter((n) => n !== out.x);
    if (rest.length >= 2) Object.assign(out, { bars: [rest[0]], lines: [rest[1]] });
    else out.type = "column";
  }
  if (!["combo"].includes(out.type) && !(out.type === "stacked" && out.long) && !out.y.length) out.y = numeric.filter((n) => n !== out.x).slice(0, out.type === "donut" ? 1 : 4);
  if (out.type !== "combo" && !(out.type === "stacked" && out.long) && !out.y.length) return { ...out, type: "table" };
  return out;
}

/** Runs one AI query: guarded, capped, with the period header. */
async function runGuarded(kql, header) {
  const problem = readOnlyProblem(kql);
  if (problem) throw Object.assign(new Error(problem), { guard: true });
  return runKql(capped(`${header}\n${kql}`, AI_ROWS), { timeoutSec: 25 });
}

/** Nationality codes (ISO 3166 alpha-3, as the tables keep them) as country names. */
function countryNames(rows) {
  const columns = Object.keys(rows[0] ?? {}).filter((c) => /^(Nationality|IssuingCountry|Country)$/.test(c));
  if (!columns.length) return rows;
  return rows.map((row) => {
    const out = { ...row };
    for (const c of columns) out[c] = COUNTRY[out[c]] ?? out[c];
    return out;
  });
}

/** The tiles' query: its one row and the columns it returns (or the error). */
async function runTiles(kpis, header) {
  try {
    const r = await runGuarded(kpis.kql, header);
    return { row: r.rows[0] ?? {}, columns: r.columns.map((c) => c.name), rows: r.rows.length };
  } catch (error) {
    return { row: {}, columns: [], rows: 0, error: error.guard ? error.message : kqlErrorText(error) };
  }
}

/** One visual's query, run and fitted to the columns it returned (or with its error). */
async function runVisual(v, header) {
  const started = Date.now();
  const base = { source: "kql", kql: `${header}\n${v.kql}`, query: v.kql };
  try {
    const result = await runGuarded(v.kql, header);
    return { ...fitFields(v, result.columns), ...base, ms: Date.now() - started, columns: result.columns, rows: countryNames(result.rows), truncated: result.rows.length >= AI_ROWS };
  } catch (error) {
    return { ...v, ...base, ms: Date.now() - started, columns: [], rows: [], error: error.guard ? error.message : kqlErrorText(error) };
  }
}

/** The report a spec makes once its queries ran: the same shape as a catalogue report. */
function assemble(spec, n, header, tiles, visuals, { id = "ai-draft", savedAt = null, started = Date.now() } = {}) {
  const row = tiles?.row ?? {};
  const out = (spec.kpis?.tiles ?? []).map((t) => {
    const raw = row[t.key];
    const prev = hasPrevious(n) ? row[`${t.key}_prev`] : null;
    const value = raw == null || raw === "" ? null : Number(raw);
    const before = prev == null || prev === "" ? null : Number(prev);
    const ok = (x) => x != null && Number.isFinite(x);
    return { key: t.key, label: t.label, format: t.format, value: ok(value) ? value : null, prev: ok(before) ? before : null, delta: ok(value) && ok(before) && before !== 0 ? (value - before) / Math.abs(before) : null, better: t.better, hint: null, gold: false, source: "kql", sub: null };
  });
  return {
    id,
    group: "mine",
    title: spec.title,
    audience: "Hotel management",
    summary: spec.description,
    icon: "sparkles",
    compare: hasPrevious(n) ? "previous" : "none",
    period: periodOf(n),
    at: new Date().toISOString(),
    ms: Date.now() - started,
    database: fabric.database,
    workspace: config.fabric.workspaceName || null,
    kpis: { tiles: out, kql: spec.kpis?.kql ? `${header}\n${spec.kpis.kql}` : null, query: spec.kpis?.kql ?? null, error: tiles?.error ?? null },
    visuals,
    value: null,
    ai: true,
    savedAt,
  };
}

/** A spec (title, tiles, visuals with KQL) run for a period: the same shape as a catalogue report. */
export async function runSpec(spec, days, { id = "ai-draft", savedAt = null } = {}) {
  const started = Date.now();
  const n = PERIODS.includes(Number(days)) ? Number(days) : 30;
  const header = aiHeader(n);
  const [tiles, visuals] = await Promise.all([spec.kpis?.kql ? runTiles(spec.kpis, header) : null, Promise.all(spec.visuals.map((v) => runVisual(v, header)))]);
  return assemble(spec, n, header, tiles, visuals, { id, savedAt, started });
}

// ---- checking every query before the report is shown ----

const TILES = "The KPI tiles";
const isText = (v) => typeof v === "boolean" || (typeof v === "string" && v.trim() !== "" && !Number.isFinite(Number(v)));
/** The tiles a tiles' result can show: their column is there and holds a number (or nothing). */
const usableTiles = (kpis, t) => kpis.tiles.filter((x) => t.columns.includes(x.key) && !isText(t.row[x.key]));
/** 0 = the query failed, 1 = it ran with no rows (or a tile has no number to show), 2 = it works. */
function scoreOf(id, plan, results) {
  if (id === "kpis") {
    const t = results.tiles;
    if (!t || t.error) return 0;
    return t.rows && usableTiles(plan.kpis, t).length === plan.kpis.tiles.length ? 2 : 1;
  }
  const v = results.visuals.get(id);
  return !v || v.error ? 0 : v.rows.length ? 2 : 1;
}

/** What does not work yet: queries that failed, tiles without a number to show, queries with no rows. */
function problemsOf(plan, results) {
  const out = [];
  if (plan.kpis && results.tiles) {
    const t = results.tiles;
    const missing = plan.kpis.tiles.filter((x) => !t.columns.includes(x.key)).map((x) => x.key);
    const text = plan.kpis.tiles.filter((x) => t.columns.includes(x.key) && isText(t.row[x.key])).map((x) => `${x.key} (“${t.row[x.key]}”)`);
    if (t.error) out.push({ id: "kpis", title: TILES, kql: plan.kpis.kql, error: t.error });
    else if (!t.rows) out.push({ id: "kpis", title: TILES, kql: plan.kpis.kql, error: NO_ROWS, empty: true });
    else if (missing.length) out.push({ id: "kpis", title: TILES, kql: plan.kpis.kql, error: `The query does not return the tile column${missing.length > 1 ? "s" : ""} ${missing.join(", ")} (it returns ${t.columns.join(", ") || "no columns"})` });
    else if (text.length) out.push({ id: "kpis", title: TILES, kql: plan.kpis.kql, error: `The tile column${text.length > 1 ? "s" : ""} ${text.join(", ")} hold${text.length > 1 ? "" : "s"} text, but a tile shows one number` });
  }
  for (const v of plan.visuals) {
    const r = results.visuals.get(v.id);
    if (r.error) out.push({ id: v.id, title: v.title, kql: v.kql, error: r.error });
    else if (!r.rows.length) out.push({ id: v.id, title: v.title, kql: v.kql, error: NO_ROWS, empty: true });
  }
  return out;
}

/** A hint for the AI, from the Eventhouse's error. */
function hintFor(error) {
  const name = UNRESOLVED.exec(error)?.[1];
  if (name) return `“${name}” is not defined at that point of the query: either it is not one of the functions or columns listed (compute a measure such as vacant rooms from the columns), or it is created in the same extend, project or summarize that uses it (KQL cannot do that: compute it in a following | extend).`;
  if (error === NO_ROWS) return "If this period really has no rows, return the query unchanged. Otherwise check each where filter against the values listed (== is case-sensitive) and that the period filter uses the function's time column.";
  if (/does not return the tile column/.test(error)) return "Return one row with a column named exactly as each tile key (rename with Key = ...).";
  if (/hold(s)? text, but a tile/.test(error)) return "Return a number in that column (e.g. the value behind the name: the best channel's revenue); a name belongs in a visual, not a tile.";
  if (/took too long/i.test(error)) return "Make it lighter: filter to the period first, summarize early, avoid joins over raw rows.";
  if (/syntax|parse|expected/i.test(error)) return "Fix the KQL syntax: one tabular query after the let statements.";
  return null;
}

/** Why a query could not be used, in plain words for the person who asked (the Eventhouse's own words stay in `error`). */
function plainReason(error) {
  const name = UNRESOLVED.exec(error)?.[1];
  if (name) return `it used “${name}”, which the data does not have`;
  if (error === NO_ROWS) return "it found no rows for the period";
  if (/does not return the tile column/.test(error)) return "it did not return the figures the tiles need";
  if (/hold(s)? text, but a tile/.test(error)) return "it gave a name where a tile needs a number";
  if (/took too long/i.test(error)) return "its query took too long";
  if (/not allowed here/i.test(error)) return "it tried something the read-only builder does not allow";
  if (/syntax|parse|expected/i.test(error)) return "its query was not valid KQL";
  return "the Eventhouse could not run its query";
}

/** The repair request: each query that does not work, its exact error, a hint and the columns of the functions it reads. */
function repairRequest(problems, schema, round) {
  const byFn = new Map(schema.map((s) => [s.fn, s]));
  const items = problems.map((p) => ({
    id: p.id,
    title: p.title,
    kql: p.kql,
    error: p.error,
    hint: hintFor(p.error),
    functions: functionsIn(p.kql).map((fn) => (byFn.has(fn) ? `${fn}(): ${columnsText(byFn.get(fn))}` : `${fn}() does not exist: use one of ${[...byFn.keys()].map((f) => `${f}()`).join(", ")}`)),
  }));
  return `Every query was run on the Eventhouse${round > 1 ? " again after your corrections" : ""}. ${items.length === 1 ? "This one does" : "These do"} not work yet. Fix each one for the same purpose, keeping the column names where possible (the tile keys and the visual's fields), and use only the columns listed for the functions it reads.
Return JSON only: {"queries": [{"id": "...", "kql": "..."}]}
${JSON.stringify(items, null, 1)}`;
}

/**
 * Runs every query of a plan before anything is shown and gives the AI up to two rounds to correct the ones that fail or
 * return nothing, with the Eventhouse's error and the schema of the functions each reads. A correction is kept only if
 * it works at least as well as before, and counts as a repair only once its query ran. What still fails is left out.
 */
async function checkPlan(plan, n, schema, messages) {
  const header = aiHeader(n);
  const results = { tiles: null, visuals: new Map() };
  const [tiles, visuals] = await Promise.all([plan.kpis ? runTiles(plan.kpis, header) : null, Promise.all(plan.visuals.map((v) => runVisual(v, header)))]);
  results.tiles = tiles;
  plan.visuals.forEach((v, i) => results.visuals.set(v.id, visuals[i]));
  const queries = plan.visuals.length + (plan.kpis ? 1 : 0);
  const tries = new Map();
  let rounds = 0;
  for (let round = 1; round <= REPAIR_ROUNDS; round++) {
    const problems = problemsOf(plan, results);
    if (!problems.length) break;
    for (const p of problems) if (!tries.has(p.id)) tries.set(p.id, { id: p.id, title: p.title, error: p.error, changed: false });
    messages.push({ role: "user", content: repairRequest(problems, schema, round) });
    const answer = await chatJson(messages, { maxTokens: 8000 }).catch((error) => {
      console.warn("[fabric-ai] the repair request failed:", String(error.message).slice(0, 200));
      return null;
    });
    if (!answer) break;
    rounds = round;
    messages.push({ role: "assistant", content: JSON.stringify(answer) });
    const changed = [];
    for (const f of list(answer.queries)) {
      const p = problems.find((x) => x.id === f?.id);
      const kql = stripRender(String(f?.kql ?? "")).slice(0, 6000);
      if (p && kql && kql !== p.kql && !changed.some((c) => c.p === p)) changed.push({ p, kql });
    }
    if (!changed.length) break;
    await Promise.all(
      changed.map(async ({ p, kql }) => {
        const before = scoreOf(p.id, plan, results);
        const v = p.id === "kpis" ? null : plan.visuals.find((x) => x.id === p.id);
        const old = v ? results.visuals.get(p.id) : results.tiles;
        const next = v ? await runVisual({ ...v, kql }, header) : await runTiles({ ...plan.kpis, kql }, header);
        if (v) results.visuals.set(p.id, next);
        else results.tiles = next;
        // A correction that works worse than the query it replaces is not taken.
        if (scoreOf(p.id, plan, results) < before) {
          if (v) results.visuals.set(p.id, old);
          else results.tiles = old;
          return;
        }
        if (v) v.kql = kql;
        else plan.kpis.kql = kql;
        tries.get(p.id).changed = true;
      }),
    );
  }
  // What still does not run is left out (tiles without a number to show too); an empty visual stays, with "No rows".
  const dropped = [];
  for (const p of problemsOf(plan, results).filter((x) => !x.empty)) {
    if (p.id === "kpis") {
      const keep = results.tiles.error ? [] : usableTiles(plan.kpis, results.tiles);
      dropped.push({ id: p.id, title: keep.length ? `${plan.kpis.tiles.length - keep.length} of the KPI tiles` : TILES, reason: plainReason(p.error), error: p.error });
      if (keep.length) plan.kpis.tiles = keep;
      else {
        plan.kpis = null;
        results.tiles = null;
      }
    } else {
      dropped.push({ id: p.id, title: p.title, reason: plainReason(p.error), error: p.error });
      plan.visuals = plan.visuals.filter((v) => v.id !== p.id);
      results.visuals.delete(p.id);
    }
  }
  const repairs = [...tries.values()].filter((t) => t.changed && !dropped.some((d) => d.id === t.id) && scoreOf(t.id, plan, results) === 2).map((t) => ({ id: t.id, title: t.title, reason: plainReason(t.error), error: t.error, fixed: true }));
  return { header, tiles: results.tiles, visuals: plan.visuals.map((v) => results.visuals.get(v.id)), repairs, dropped, checked: { queries, rounds } };
}

let building = 0;

/**
 * Builds (or refines) a report from a request in plain words: the AI plans tiles and visuals with KQL from the live
 * schema and the hotel's facts, every query runs before the report is shown (two repair rounds, then what still fails is
 * left out and said so), then the AI writes the narrative from the results.
 * `spec` + `history`: the current report and the requests so far, for a follow-up ("add…", "split by…").
 */
export async function buildReport({ prompt, days = 30, spec = null, history = [] } = {}) {
  aiReady();
  const ask = str(prompt, 600);
  if (ask.length < 4) throw Object.assign(new Error("Describe the report you need"), { status: 400 });
  if (building >= 3) throw Object.assign(new Error("The AI is building other reports: try again in a moment"), { status: 429 });
  building += 1;
  const started = Date.now();
  try {
    let n = PERIODS.includes(Number(days)) ? Number(days) : 30;
    const before = spec ? sanitizeSpec(spec) : null;
    const asked = list(history).map((h) => str(h, 600)).filter(Boolean).slice(-6);
    const schema = await liveSchema();
    const messages = [{ role: "system", content: await plannerPrompt(schema) }];
    if (before) {
      messages.push({ role: "user", content: asked.length ? `Build a report: ${asked.join(" Then: ")}` : `Build a report: ${before.title}` });
      messages.push({ role: "assistant", content: JSON.stringify({ ...before, days: n }) });
      messages.push({ role: "user", content: `Change the report: ${ask}\nKeep what still fits and return the whole report JSON again.` });
    } else {
      messages.push({ role: "user", content: `Build a report: ${ask}` });
    }
    const raw = await chatJson(messages, { maxTokens: 12_000 });
    const plan = sanitizeSpec(raw);
    if (!plan.visuals.length) throw Object.assign(new Error("The AI did not plan any visual: describe the report in another way"), { status: 422 });
    if (PERIODS.includes(Number(raw?.days))) n = Number(raw.days);
    messages.push({ role: "assistant", content: JSON.stringify({ ...plan, days: n }) });
    const checked = await checkPlan(plan, n, schema, messages);
    if (!plan.visuals.length) throw Object.assign(new Error(`The AI could not build a working visual for this request (${checked.dropped.map((d) => d.reason).join("; ")}): describe it in another way`), { status: 422 });
    const report = assemble(plan, n, checked.header, checked.tiles, checked.visuals, { started });
    const narrative = await narrate(report).catch((error) => ({ error: `The AI could not write the summary: ${String(error.message).slice(0, 160)}` }));
    // In the audit log: what was built and how (never the request's words: they are the AI's prompt).
    auditLog.record({ category: "data", action: before ? "Changed a report with AI" : "Built a report with AI", target: plan.title, detail: `${plan.visuals.length} visuals on Microsoft Fabric${checked.repairs.length ? `, ${checked.repairs.length} queries repaired` : ""}${checked.dropped.length ? `, ${checked.dropped.length} left out` : ""} · the last ${n} days · ${Date.now() - started} ms`, source: "fabric-ai", data: { days: n, visuals: plan.visuals.length, repairs: checked.repairs.length, dropped: checked.dropped.length, database: fabric.database || null } });
    return { spec: plan, report, narrative, history: [...asked, ask].slice(-8), repairs: checked.repairs, dropped: checked.dropped, checked: checked.checked, model: config.chat.deployment || null, ms: Date.now() - started };
  } catch (error) {
    auditLog.record({ category: "data", action: "Could not build a report with AI", outcome: "failure", detail: `${String(error.message).slice(0, 300)} · ${Date.now() - started} ms`, source: "fabric-ai" });
    throw error;
  } finally {
    building -= 1;
  }
}

// ---------------- My reports (data/fabric-reports.json) ----------------

let saved = null;
async function loadSaved() {
  if (!saved) {
    const data = await readJson(SAVED_FILE).catch(() => null);
    saved = Array.isArray(data?.reports) ? data.reports : [];
  }
  return saved;
}
const persist = () => saveFile(JSON.stringify({ version: 1, reports: saved }, null, 2));

/** A spec from the browser, checked: the same sanitising as the AI's and every query read-only. */
function checkedSpec(spec) {
  const clean = sanitizeSpec(spec);
  if (!clean.visuals.length) throw Object.assign(new Error("A report needs at least one visual"), { status: 400 });
  for (const kql of [clean.kpis?.kql, ...clean.visuals.map((v) => v.kql)].filter(Boolean)) {
    const problem = readOnlyProblem(kql);
    if (problem) throw Object.assign(new Error(problem), { status: 400 });
  }
  return clean;
}

const listItem = (r) => ({ id: r.id, title: r.spec.title, description: r.spec.description, days: r.days, visuals: r.spec.visuals.length, tiles: r.spec.kpis?.tiles.length ?? 0, prompt: r.history.at(-1) ?? null, createdAt: r.createdAt, updatedAt: r.updatedAt });

export async function listSaved() {
  return (await loadSaved()).map(listItem).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function saveReport({ spec, days = 30, history = [], title = null } = {}) {
  const reports = await loadSaved();
  if (reports.length >= MAX_SAVED) throw Object.assign(new Error(`My reports holds ${MAX_SAVED} reports: delete one first`), { status: 409 });
  const clean = checkedSpec(spec);
  if (title) clean.title = str(title, 90) || clean.title;
  const now = new Date().toISOString();
  const record = { id: `mine-${crypto.randomUUID().slice(0, 8)}`, spec: clean, days: PERIODS.includes(Number(days)) ? Number(days) : 30, history: list(history).map((h) => str(h, 600)).filter(Boolean).slice(-8), createdAt: now, updatedAt: now };
  reports.push(record);
  await persist();
  auditLog.record({ category: "data", action: "Saved a report to My reports", target: clean.title, detail: `${record.id} · ${clean.visuals.length} visuals · the last ${record.days} days`, source: "fabric-ai", data: { reportId: record.id } });
  return listItem(record);
}

export async function updateSaved(id, { spec, days, history, title } = {}) {
  const record = (await loadSaved()).find((r) => r.id === id);
  if (!record) throw Object.assign(new Error("No such report in My reports"), { status: 404 });
  if (spec) record.spec = checkedSpec(spec);
  if (title) record.spec.title = str(title, 90) || record.spec.title;
  if (days != null && PERIODS.includes(Number(days))) record.days = Number(days);
  if (history) record.history = list(history).map((h) => str(h, 600)).filter(Boolean).slice(-8);
  record.updatedAt = new Date().toISOString();
  runs.clear();
  await persist();
  auditLog.record({ category: "data", action: "Changed a report in My reports", target: record.spec.title, detail: `${record.id}${spec ? " · its visuals" : ""}${title ? " · its title" : ""}${days != null ? ` · the last ${record.days} days` : ""}`, source: "fabric-ai", data: { reportId: record.id } });
  return listItem(record);
}

export async function deleteSaved(id) {
  const reports = await loadSaved();
  const i = reports.findIndex((r) => r.id === id);
  if (i < 0) throw Object.assign(new Error("No such report in My reports"), { status: 404 });
  const [gone] = reports.splice(i, 1);
  runs.clear();
  await persist();
  auditLog.record({ category: "data", action: "Deleted a report from My reports", target: gone.spec?.title ?? id, detail: id, source: "fabric-ai", data: { reportId: id } });
  return { ok: true };
}

const runs = new Map();
/** A saved report run on fresh data for a period (cached five minutes). */
export async function runSaved(id, days, { fresh = false } = {}) {
  if (!fabric.enabled) throw unavailable();
  const record = (await loadSaved()).find((r) => r.id === id);
  if (!record) throw Object.assign(new Error("No such report in My reports"), { status: 404 });
  const n = PERIODS.includes(Number(days)) ? Number(days) : record.days;
  const key = `${id}|${n}|${record.updatedAt}|${hotelToday()}`;
  const hit = runs.get(key);
  const audit = (detail, outcome = "success") => auditLog.record({ category: "data", action: outcome === "failure" ? `Could not run the saved report “${record.spec.title}”` : `${detail ? "Ran" : "Opened"} the saved report “${record.spec.title}”`, outcome, target: id, detail: [`the last ${n} days`, fabric.database || null, detail ?? "from the copy of the last five minutes"].filter(Boolean).join(" · "), source: "fabric-ai", data: { reportId: id, days: n } });
  if (!fresh && hit && Date.now() - hit.at < CACHE_MS) {
    audit(null);
    return hit.promise;
  }
  const promise = runSpec(record.spec, n, { id, savedAt: record.updatedAt })
    .then((report) => {
      audit(`on Microsoft Fabric${report.ms != null ? ` in ${report.ms} ms` : ""}`);
      return { ...report, spec: record.spec, history: record.history };
    })
    .catch((error) => {
      runs.delete(key);
      audit(String(error.message).slice(0, 300), "failure");
      throw error;
    });
  runs.set(key, { at: Date.now(), promise });
  return promise;
}

/** "Summarize with AI" on a saved report. */
export function summarizeSaved(id, days, { fresh = false } = {}) {
  aiReady();
  return cachedSummary(`saved|${id}|${days}|${hotelToday()}`, async () => narrate(await runSaved(id, days)), fresh);
}
