// The edition kit: what makes an industry edition look and work like QNBN's (the Telecommunications edition) without
// systems of its own. An edition's model (server/editions/<id>.js) describes the organisation's operations in its own
// words: two headline figures and two targets it is judged on, its work queue on the SLA clock, why work arises, its
// largest accounts, revenue, the pipeline, 30 days and 24 hours of history, the business case, the operations board,
// its Dynamics 365 records and its acronyms. This module turns a model into the live figures the home page, the CRM
// page, the top bar and the AI read: the same for every console and the AI within a day, moving with the clock. A pack
// without a model (an AI-generated one drafted before models existed) gets one derived from the pack itself.
//
// Model shape (every list is optional except where said; see server/editions/oilgas.js for a complete one):
//   scale: "6 LNG trains · 77 MTPA · 14 platforms"            the line under the organisation's name
//   headline: [2 × { label, icon, color, value, decimals, prefix, suffix, unit, sub, title, spark: daily|hourly|revenue, meter: { value, max, label } }]
//   rings: [2 × { label, icon, value (0-1), target (0-1), sub, title }]
//   queue: { label, title, noun: [one, many], prefix, sla: { P1..P4 hours }, clock, items: [{ priority, account, title, cause, agent, age (hours), clock }] }
//   causes: { title, meta, items: [{ key, label, share }] }      accounts: { title, items: [{ name, value }] }
//   revenue: { title, bar, line, base, trend, season, lineBase }  pipeline: { label, title, meta, unit, stages: [[name, count]], atRisk, valueQar }
//   daily: { title, bars, base, line: { label, unit, base, floor, ceil, decimals, dip, invert } }
//   hourly: { title, bars: { label, base }, line: { label, unit, base, amp, decimals }, event: { label, hoursAgo, bars, line } }
//   incident: { id, title, detail, hoursAgo } | null           iot / twin: { name, value, unit, meaning, detail }
//   case: { serves, pain, success: [[lead, text]] }            impact: "trips, cargoes and alarms"
//   ask: { placeholder, questions: [] }                        board: [{ title, icon, meta, columns: [], rows: [[cells]] }]
//   records: [{ id, label, icon, entity, columns: [[key, label, format]], rows: [{ id, ...fields }] }]
//   acronyms: [[term, meaning, note]]
//   alarms: [{ key, severity, source, tab, objects: [record ids], title, detail, status, account, cause, agent, actions,
//              approval, resolve, minutes: [min, max] }]       what its monitoring raises through the day (edition-live.js)
//   showcase: { requests, question, customers, partners, alarms, incident, copilot }   its Showcase stories (booth.js)
// An edition's data module (server/editions/more/<id>.js) adds rows, work, alarms and stories to its model.
import { createHash } from "node:crypto";
import { liveOf } from "./edition-live.js";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const DOHA = 3 * HOUR;
const MAX_CACHE = 40;
export const PRIORITIES = ["P1", "P2", "P3", "P4"];
export const KIT_ICONS = ["activity", "alert", "battery", "briefcase", "building", "cable", "chart", "check", "clipboard", "clock", "cpu", "droplets", "factory", "film", "flame", "fuel", "gauge", "globe", "hard-hat", "landmark", "map-pin", "megaphone", "package", "plane", "radio", "shield", "ship", "sun", "thermometer", "timer", "truck", "tv", "users", "wallet", "wind", "wrench", "zap"];
const ICON_SET = new Set(KIT_ICONS);
export const CELL_FORMATS = ["text", "qar", "int", "num1", "pct", "date", "badge", "priority"];
const FORMAT_SET = new Set(CELL_FORMATS);
const COLORS = ["#e11d48", "#f97316", "#8b5cf6", "#2563eb", "#0d9488", "#f5b301", "#ec4899", "#06b6d4", "#94a3b8"];
const KPI_COLORS = ["#0d9488", "#2563eb", "#7c3aed", "#0891b2"];
const DEFAULT_SLA = { P1: 4, P2: 12, P3: 48, P4: 120 };
export const ROLE_KEYS = ["concierge", "frontoffice", "transport", "operations", "finance", "hr", "it"];
export const ALARM_SEVERITIES = ["critical", "major", "minor", "warning"];
export const MAX_QUEUE = 24;
export const MAX_BOARD_ROWS = 16;
export const MAX_RECORD_ROWS = 60;

const clip = (text, max) => {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const num = (v, fallback = 0) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round = (v, d = 0) => Math.round(v * 10 ** d) / 10 ** d;
const list = (v, max = 50) => (Array.isArray(v) ? v.slice(0, max) : []);
const capital = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const icon = (name, fallback = "activity") => (ICON_SET.has(name) ? name : fallback);

/** A seeded random generator (the same figures for the same seed: every console and the AI read the same day). */
function random(seed) {
  let a = createHash("sha256").update(String(seed)).digest().readUInt32LE(0);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const dohaDay = (ms) => new Date(ms + DOHA).toISOString().slice(0, 10);
const dayStart = (ymd) => Date.parse(`${ymd}T00:00:00+03:00`);
const monthOf = (ms) => new Date(ms + DOHA).toISOString().slice(0, 7);
const weekend = (ymd) => [5, 6].includes(new Date(`${ymd}T12:00:00Z`).getUTCDay());

// ---------------- the model: cleaned, checked, or derived from the pack ----------------

const pair = (v) => (Array.isArray(v) ? [clip(v[0], 60), clip(v[1], 260)] : null);
const cell = (v) => (v && typeof v === "object" && !Array.isArray(v) ? { t: clip(v.t ?? v.text, 80), tone: ["ok", "warn", "bad", "info"].includes(v.tone) ? v.tone : null } : typeof v === "number" ? v : clip(v, 120));

/** A model as the kit uses it: every field checked and clipped, defaults where the model leaves something out. */
export function cleanModel(raw, pack) {
  const m = raw && typeof raw === "object" ? raw : {};
  const derived = m.derived ? null : deriveModel(pack);
  const pick = (key) => (m[key] && (typeof m[key] !== "object" || Object.keys(m[key]).length) ? m[key] : derived?.[key]);
  const headline = list(pick("headline"), 2).map((k, i) => ({
    label: clip(k.label, 34) || `Measure ${i + 1}`,
    icon: icon(k.icon),
    color: /^#[0-9a-f]{6}$/i.test(k.color ?? "") ? k.color : KPI_COLORS[i],
    value: num(k.value),
    decimals: clamp(Math.round(num(k.decimals)), 0, 3),
    prefix: clip(k.prefix, 8),
    suffix: clip(k.suffix, 6),
    unit: clip(k.unit, 16),
    sub: clip(k.sub, 60),
    title: clip(k.title, 240),
    spark: ["daily", "hourly", "revenue"].includes(k.spark) ? k.spark : null,
    meter: k.meter && Number.isFinite(Number(k.meter.value)) ? { value: num(k.meter.value), max: Math.max(1, num(k.meter.max, 1)), label: clip(k.meter.label, 60) } : null,
  }));
  const rings = list(pick("rings"), 2).map((k, i) => ({ label: clip(k.label, 34) || `Target ${i + 1}`, icon: icon(k.icon, "timer"), value: clamp(num(k.value, 0.9), 0, 1), target: clamp(num(k.target, 0.9), 0, 1), sub: clip(k.sub, 60), title: clip(k.title, 240) }));
  const q = pick("queue") ?? {};
  const noun = Array.isArray(q.noun) && q.noun.length === 2 ? [clip(q.noun[0], 24), clip(q.noun[1], 26)] : ["case", "cases"];
  const sla = Object.fromEntries(PRIORITIES.map((p) => [p, clamp(num(q.sla?.[p], DEFAULT_SLA[p]), 0.25, 24 * 60)]));
  const queue = {
    label: clip(q.label, 34) || `Open ${noun[1]}`,
    title: clip(q.title, 60) || `${capital(noun[1])} being worked`,
    noun,
    prefix: /^[A-Z]{2,4}$/.test(q.prefix ?? "") ? q.prefix : "CS",
    sla,
    clock: clip(q.clock, 30) || "SLA clock",
    items: list(q.items, MAX_QUEUE)
      .map((x) => ({ priority: PRIORITIES.includes(x.priority) ? x.priority : "P3", account: clip(x.account, 60), title: clip(x.title, 140), cause: clip(x.cause, 30), agent: ROLE_KEYS.includes(x.agent) ? x.agent : "operations", age: clamp(num(x.age, 2), 0.05, 24 * 30), clock: x.clock !== false }))
      .filter((x) => x.title),
  };
  const causes = pick("causes") ?? {};
  const accounts = pick("accounts") ?? {};
  const rv = pick("revenue") ?? {};
  const pl = pick("pipeline") ?? {};
  const dl = pick("daily") ?? {};
  const hr = pick("hourly") ?? {};
  const cs = pick("case") ?? {};
  const ask = pick("ask") ?? {};
  return {
    scale: clip(pick("scale"), 120),
    headline,
    rings,
    queue,
    causes: { title: clip(causes.title, 60) || "Why work arises", meta: clip(causes.meta, 80) || `${noun[1]} by cause · 90 days`, items: list(causes.items, 8).map((c, i) => ({ key: clip(c.key, 30) || `c${i}`, label: clip(c.label, 60), share: Math.max(0, num(c.share)), color: /^#[0-9a-f]{6}$/i.test(c.color ?? "") ? c.color : COLORS[i % COLORS.length] })).filter((c) => c.label && c.share > 0) },
    accounts: { title: clip(accounts.title, 60) || "Largest accounts · monthly", items: list(accounts.items, 6).map((a) => ({ name: clip(a.name, 40), value: Math.max(0, num(a.value)) })).filter((a) => a.name) },
    revenue: { title: clip(rv.title, 60) || "Revenue · 12 months", bar: clip(rv.bar, 60) || "Revenue (QAR)", line: clip(rv.line, 60) || "Penalties and credits", base: Math.max(1, num(rv.base, 25e6)), trend: clamp(num(rv.trend, 0.006), -0.05, 0.08), season: clamp(num(rv.season, 0.03), 0, 0.3), lineBase: Math.max(0, num(rv.lineBase, num(rv.base, 25e6) * 0.004)) },
    pipeline: { label: clip(pl.label, 34) || "In flight", title: clip(pl.title, 60) || "Work in flight", meta: clip(pl.meta, 90), unit: clip(pl.unit, 24) || "open", stages: list(pl.stages, 10).map((s) => [clip(Array.isArray(s) ? s[0] : s?.name, 24), Math.max(0, Math.round(num(Array.isArray(s) ? s[1] : s?.count)))]).filter(([n]) => n), atRisk: Math.max(0, Math.round(num(pl.atRisk))), valueQar: Math.max(0, num(pl.valueQar)) },
    daily: { title: clip(dl.title, 70) || "Incidents & availability · last 30 days", bars: clip(dl.bars, 40) || "incidents", base: clamp(num(dl.base, 6), 0.2, 400), line: { label: clip(dl.line?.label, 40) || "Availability", unit: clip(dl.line?.unit, 8) || "%", base: num(dl.line?.base, 99.9), floor: num(dl.line?.floor, num(dl.line?.base, 99.9) - 2), ceil: num(dl.line?.ceil, dl.line?.unit === "%" || !dl.line?.unit ? 100 : num(dl.line?.base, 99.9) * 1.2), decimals: clamp(Math.round(num(dl.line?.decimals, 2)), 0, 3), dip: Math.max(0, num(dl.line?.dip, 0.15)), invert: dl.line?.invert !== false } },
    hourly: { title: clip(hr.title, 70) || "Sensor alerts · last 24 hours", bars: { label: clip(hr.bars?.label, 40) || "Alerts", base: clamp(num(hr.bars?.base, 4), 0, 5000) }, line: { label: clip(hr.line?.label, 40) || "Load", unit: clip(hr.line?.unit, 10), base: num(hr.line?.base, 60), amp: clamp(num(hr.line?.amp, 0.25), 0, 0.9), decimals: clamp(Math.round(num(hr.line?.decimals, 1)), 0, 3) }, event: hr.event?.label ? { label: clip(hr.event.label, 80), hoursAgo: clamp(Math.round(num(hr.event.hoursAgo, 3)), 0, 23), bars: Math.max(0, num(hr.event.bars, 10)), line: num(hr.event.line, 1.4) } : null },
    incident: m.incident === null ? null : (pick("incident")?.title ? { id: clip(pick("incident").id, 20) || "MI-26-101", title: clip(pick("incident").title, 120), detail: clip(pick("incident").detail, 200), hoursAgo: clamp(num(pick("incident").hoursAgo, 1.5), 0.1, 48) } : null),
    iot: { name: clip(pick("iot")?.name, 40) || "Sensors", value: Math.max(0, num(pick("iot")?.value, 1200)), unit: clip(pick("iot")?.unit, 30) || "sensors live", meaning: clip(pick("iot")?.meaning, 90), detail: clip(pick("iot")?.detail, 120) },
    twin: { name: clip(pick("twin")?.name, 40) || "3D Digital Twin", value: Math.max(0, num(pick("twin")?.value, 1)), unit: clip(pick("twin")?.unit, 30) || "sites in 3D", meaning: clip(pick("twin")?.meaning, 90), detail: clip(pick("twin")?.detail, 120) },
    case: { serves: list(cs.serves, 6).map(pair).filter(Boolean), pain: list(cs.pain, 6).map(pair).filter(Boolean), success: list(cs.success, 7).map(pair).filter(Boolean) },
    impact: clip(pick("impact"), 120) || `${noun[1]}, alarms and conversations`,
    ask: { placeholder: clip(ask.placeholder, 120) || "Ask about the operation…", questions: list(ask.questions, 8).map((x) => clip(x, 140)).filter(Boolean) },
    board: list(pick("board"), 5).map((b) => ({ title: clip(b.title, 60), icon: icon(b.icon, "clipboard"), meta: clip(b.meta, 90), columns: list(b.columns, 7).map((c) => clip(c, 30)), rows: list(b.rows, MAX_BOARD_ROWS).map((r) => list(r, 7).map(cell)) })).filter((b) => b.title && b.rows.length),
    records: list(pick("records"), 7)
      .map((t) => ({
        id: /^[a-z][a-z0-9-]{1,24}$/.test(t.id ?? "") ? t.id : null,
        label: clip(t.label, 30),
        icon: icon(t.icon, "clipboard"),
        entity: clip(t.entity, 40),
        columns: list(t.columns, 8).map((c) => [clip(c[0], 30), clip(c[1], 30), FORMAT_SET.has(c[2]) ? c[2] : "text"]).filter(([k]) => k),
        rows: list(t.rows, MAX_RECORD_ROWS).map((r) => Object.fromEntries(Object.entries(r ?? {}).slice(0, 16).map(([k, v]) => [clip(k, 30), typeof v === "number" ? v : clip(v, 400)]))).filter((r) => r.id),
      }))
      .filter((t) => t.id && t.label && t.rows.length && t.id !== "queue" && t.id !== "glossary"),
    acronyms: list(pick("acronyms"), 60).map((a) => (Array.isArray(a) ? [clip(a[0], 16), clip(a[1], 90), clip(a[2], 200)] : null)).filter((a) => a?.[0] && a[1]),
    alarms: list(m.alarms, 40)
      .map((a) => {
        const lo = clamp(Math.round(num(a.minutes?.[0], 20)), 3, 720);
        return {
          key: /^[a-z0-9][a-z0-9-]{1,40}$/.test(a.key ?? "") ? a.key : null,
          severity: ALARM_SEVERITIES.includes(a.severity) ? a.severity : "minor",
          source: clip(a.source, 70) || "Monitoring",
          tab: clip(a.tab, 25),
          objects: list(a.objects, 8).map((o) => clip(o, 40)).filter(Boolean),
          title: clip(a.title, 120),
          detail: clip(a.detail, 260),
          status: clip(a.status, 30),
          account: clip(a.account, 60),
          cause: clip(a.cause, 30),
          agent: ROLE_KEYS.includes(a.agent) ? a.agent : "operations",
          actions: list(a.actions, 4).map((x) => clip(x, 140)).filter(Boolean),
          approval: a.approval ? clip(a.approval, 160) : null,
          resolve: clip(a.resolve, 160),
          minutes: [lo, clamp(Math.round(num(a.minutes?.[1], lo * 3)), lo + 2, 1440)],
        };
      })
      .filter((a) => a.key && a.title && a.objects.length),
    // An edition's own Showcase stories: a built-in edition's (its data module's), never a drafted pack's.
    showcase: !pack?.createdAt && m.showcase && typeof m.showcase === "object" ? m.showcase : null,
  };
}

/** What is wrong with a hand-written model (an empty list when it is complete): the tests and the authors check it. */
export function modelProblems(raw) {
  const p = [];
  const m = raw ?? {};
  if (!m.scale) p.push("scale is missing");
  if (list(m.headline).length !== 2) p.push("headline needs exactly 2 figures");
  if (list(m.rings).length !== 2) p.push("rings needs exactly 2 targets");
  for (const r of list(m.rings)) if (!(r.value > 0 && r.value <= 1 && r.target > 0 && r.target <= 1)) p.push(`ring ${r.label}: value and target are fractions (0-1)`);
  if (list(m.queue?.items).length < 6) p.push("queue needs at least 6 items");
  for (const x of list(m.queue?.items)) {
    if (!PRIORITIES.includes(x.priority)) p.push(`queue item ${x.title}: priority is P1-P4`);
    if (!ROLE_KEYS.includes(x.agent)) p.push(`queue item ${x.title}: agent is one of ${ROLE_KEYS.join(", ")}`);
  }
  if (!/^[A-Z]{2,4}$/.test(m.queue?.prefix ?? "")) p.push("queue.prefix is 2-4 capital letters");
  if (list(m.causes?.items).length < 4) p.push("causes needs at least 4 items");
  if (list(m.accounts?.items).length < 5) p.push("accounts needs at least 5 items");
  if (!(m.revenue?.base > 0)) p.push("revenue.base is missing");
  if (list(m.pipeline?.stages).length < 4) p.push("pipeline needs at least 4 stages");
  if (!m.daily?.line?.label) p.push("daily.line is missing");
  if (!m.hourly?.line?.label || !m.hourly?.bars?.label) p.push("hourly needs bars and line");
  for (const k of ["serves", "pain", "success"]) if (list(m.case?.[k]).length < 4) p.push(`case.${k} needs at least 4 rows`);
  if (list(m.ask?.questions).length < 4) p.push("ask needs at least 4 questions");
  if (list(m.board).length < 3) p.push("board needs at least 3 sections");
  for (const b of list(m.board)) for (const r of list(b.rows)) if (r.length !== list(b.columns).length) p.push(`board ${b.title}: each row has as many cells as columns`);
  if (list(m.records).length < 4) p.push("records needs at least 4 tabs");
  for (const t of list(m.records)) {
    if (list(t.rows).length < 6) p.push(`records ${t.id}: at least 6 rows`);
    const ids = new Set();
    for (const r of list(t.rows)) {
      if (!r.id) p.push(`records ${t.id}: every row has an id`);
      if (ids.has(r.id)) p.push(`records ${t.id}: duplicate id ${r.id}`);
      ids.add(r.id);
    }
    for (const c of list(t.columns)) if (c[2] && !FORMAT_SET.has(c[2])) p.push(`records ${t.id}: unknown format ${c[2]}`);
  }
  if (list(m.acronyms).length < 15) p.push("acronyms needs at least 15 entries");
  for (const k of [...list(m.headline), ...list(m.rings), ...list(m.board), ...list(m.records)]) if (k.icon && !ICON_SET.has(k.icon)) p.push(`unknown icon ${k.icon} (use ${KIT_ICONS.join(", ")})`);
  return p;
}

/** A model from the pack alone (an AI-generated pack, or one without its own): its terms, KPIs, assets and people. */
export function deriveModel(pack) {
  const t = { customer: "customer", customers: "customers", booking: "booking", bookings: "bookings", site: "site", ...pack?.terms };
  const name = pack?.name ?? "Industry";
  const short = pack?.brand?.short ?? name;
  const r = random(`derive:${pack?.id}`);
  const assets = list(pack?.assets, 6);
  const orgs = [...new Set(list(pack?.contacts, 12).map((c) => c.organisation).filter((o) => o && o !== pack?.brand?.name))];
  const accounts = [...orgs, `${capital(t.customers)}: corporate`, `${capital(t.customers)}: government`, `${capital(t.customers)}: SMEs`, `${capital(t.customers)}: private`, "Partners"].slice(0, 6);
  const kpis = list(pack?.kpis, 6);
  const noun = [t.booking === "booking" ? "case" : `${t.booking} case`, t.booking === "booking" ? "cases" : `${t.booking} cases`];
  const items = [
    ...assets.map((a, i) => ({ priority: i === 0 ? "P1" : i < 3 ? "P2" : "P3", account: accounts[i % accounts.length], title: `${a.name}: ${clip(a.watch, 80).toLowerCase()}`, cause: "asset", agent: "operations", age: 0.5 + i * 2.2 })),
    { priority: "P2", account: accounts[1] ?? "Corporate", title: `A ${t.customer} escalated a delayed ${t.booking}`, cause: "service", agent: "concierge", age: 3.1 },
    { priority: "P3", account: accounts[2] ?? "Government", title: `Approval waiting above the spend limit`, cause: "approval", agent: "finance", age: 6.4 },
    { priority: "P3", account: accounts[3] ?? "SMEs", title: "A shift gap tomorrow morning", cause: "staffing", agent: "hr", age: 9.2 },
    { priority: "P4", account: accounts[0] ?? "Partners", title: "A system update to schedule with the vendor", cause: "systems", agent: "it", age: 20 },
  ].slice(0, 10);
  return {
    derived: true,
    scale: clip(pack?.brand?.description ?? name, 120),
    headline: [
      { label: kpis[0] ? clip(kpis[0], 34) : "Service availability", icon: "activity", color: "#0d9488", value: 99.6 + r() * 0.35, decimals: 2, suffix: "%", sub: "30 days · target 99.5%", spark: "daily" },
      { label: `Active ${t.customers}`, icon: "users", color: "#2563eb", value: Math.round(8000 + r() * 40000), unit: "active", sub: `${capital(t.customers)} served this month` },
    ],
    rings: [
      { label: kpis[1] ? clip(kpis[1], 34) : "Resolved in SLA", icon: "timer", value: 0.9 + r() * 0.07, target: 0.9, sub: "90 days · target 90%" },
      { label: kpis[2] ? clip(kpis[2], 34) : "First-time fix", icon: "check", value: 0.82 + r() * 0.1, target: 0.85, sub: "90 days · target 85%" },
    ],
    queue: { label: `Open ${noun[1]}`, title: `${capital(noun[1])} being worked`, noun, prefix: "CS", sla: DEFAULT_SLA, clock: "SLA clock", items },
    causes: { title: `Why ${noun[1]} arise`, items: [...assets.slice(0, 4).map((a, i) => ({ key: `a${i}`, label: clip(a.name, 50), share: 22 - i * 4 })), { key: "service", label: `${capital(t.customer)} requests`, share: 18 }, { key: "systems", label: "Systems", share: 9 }] },
    accounts: { title: `Largest ${t.customers} · monthly`, items: accounts.map((a, i) => ({ name: a, value: Math.round((2.4e6 - i * 3.1e5) * (0.8 + r() * 0.4)) })) },
    revenue: { title: "Revenue · 12 months", bar: "Revenue (QAR)", line: "Penalties and credits", base: 30e6 + r() * 30e6, trend: 0.006, season: 0.04 },
    pipeline: { label: `${capital(t.bookings)} in flight`, title: `${capital(t.bookings)} in flight`, meta: "request to completion", unit: "open", stages: [["Requested", 9], ["Assessed", 7], ["Approved", 6], ["Scheduled", 8], ["In progress", 11], ["Completed", 4]], atRisk: 3, valueQar: 12e6 },
    daily: { title: "Incidents & availability · last 30 days", bars: "incidents", base: 5, line: { label: "Service availability", unit: "%", base: 99.85, floor: 98.8, ceil: 100, decimals: 2, dip: 0.25 } },
    hourly: { title: "Sensor alerts · last 24 hours", bars: { label: "Alerts raised", base: 3 }, line: { label: "Load", unit: "%", base: 62, amp: 0.25, decimals: 0 } },
    incident: null,
    iot: { name: "IoT sensors", value: 1200 + Math.round(r() * 3000), unit: "sensors live", meaning: assets.map((a) => a.name).slice(0, 3).join(" · "), detail: `${assets.length} asset groups watched by AI` },
    twin: { name: "3D Digital Twin", value: 1, unit: `${t.site} in 3D`, meaning: "Live in 3D: people, assets and AI agents", detail: "Sensors and missions on the model" },
    case: {
      serves: [["Operations:", `every open ${noun[0]} on its clock`], [`${capital(t.customers)}:`, "24/7 by phone, WhatsApp, SMS and email"], ["Finance:", "approvals and spend above the limit"], ["Field & partners:", "dispatched and confirmed by the agents"]],
      pain: [["Work triaged by hand", "and chased by phone"], ["The same facts to everyone,", "at different times"], ["Failures found", "when they happen, not before"], ["Approvals waiting", "in inboxes"]],
      success: [["Response:", "instant, 24/7"], ["SLA:", "every clock watched by AI"], ["Failures avoided:", "predicted from the sensors"], ["Staff time:", "returned to the work that needs people"]],
    },
    impact: `${noun[1]}, alarms and conversations`,
    ask: { placeholder: `Ask about ${t.customers}, ${noun[1]}, ${t.bookings} or the ${t.site}…`, questions: [`Which ${noun[1]} are closest to breaching their SLA?`, `Who are our largest ${t.customers}?`, "What did the AI agents do today, and what value did they create?", "Is any equipment at risk right now?"] },
    board: [
      { title: `${capital(noun[1])} by priority`, icon: "clipboard", columns: ["Priority", "Open", "Oldest", "SLA"], rows: [["P1", 1, "1 h", { t: "On track", tone: "ok" }], ["P2", 3, "5 h", { t: "1 at risk", tone: "warn" }], ["P3", 4, "9 h", { t: "On track", tone: "ok" }], ["P4", 2, "20 h", { t: "On track", tone: "ok" }]] },
      { title: "Assets the AI watches", icon: "gauge", columns: ["Asset group", "Watching for", "Health"], rows: assets.map((a, i) => [a.name, clip(a.watch, 60), { t: i === 0 ? "At risk" : "Healthy", tone: i === 0 ? "warn" : "ok" }]) },
      { title: "Processes ready to run", icon: "check", columns: ["Process", "Led by", "Steps"], rows: list(pack?.processes, 6).map((p) => [p.name, pack.agents?.[p.leadAgent]?.name ?? p.leadAgent, p.steps?.length ?? 0]) },
    ].filter((b) => b.rows.length),
    records: [
      { id: "accounts", label: capital(t.customers), icon: "building", entity: "account", columns: [["name", "Name"], ["segment", "Segment"], ["value", "Monthly value", "qar"], ["status", "Status", "badge"]], rows: accounts.map((a, i) => ({ id: `AC-${1001 + i}`, name: a, segment: ["Corporate", "Government", "SME", "Private", "Partner", "Corporate"][i], value: Math.round(2.4e6 - i * 3.1e5), status: "Active" })) },
      { id: "assets", label: "Assets", icon: "gauge", entity: "msdyn_customerasset", columns: [["name", "Asset group"], ["watch", "Watched for"], ["health", "Health", "badge"]], rows: assets.map((a, i) => ({ id: `AS-${2001 + i}`, name: a.name, watch: a.watch, health: i === 0 ? "At risk" : "Healthy" })) },
      { id: "people", label: "People", icon: "users", entity: "contact", columns: [["name", "Name"], ["role", "Role"], ["organisation", "Organisation"]], rows: list(pack?.contacts, 20).map((c, i) => ({ id: `CT-${3001 + i}`, name: c.name, role: c.role, organisation: c.organisation })) },
      { id: "processes", label: "Processes", icon: "check", entity: "msdyn_playbooktemplate", columns: [["name", "Process"], ["lead", "Led by"], ["steps", "Steps", "int"]], rows: list(pack?.processes, 20).map((p, i) => ({ id: `PR-${4001 + i}`, name: p.name, lead: pack.agents?.[p.leadAgent]?.name ?? p.leadAgent, steps: p.steps?.length ?? 0, description: p.description })) },
    ].filter((x) => x.rows.length),
    acronyms: list(pack?.acronyms, 60),
  };
}

const cache = new Map();
/** The pack's model, cleaned once (by the pack and the moment it was made). */
export function modelOf(pack) {
  if (!pack || pack.id === "hospitality" || pack.id === "telecom") return null;
  const key = `${pack.id}|${pack.createdAt ?? "built-in"}|${pack.model ? "own" : "derived"}`;
  let m = cache.get(key);
  if (!m) {
    m = cleanModel(pack.model ?? deriveModel(pack), pack);
    if (cache.size > MAX_CACHE) cache.clear();
    cache.set(key, m);
  }
  return m;
}

// ---------------- live figures ----------------

/** The open queue: each item opened `age` hours before this morning's anchor, so it ages through the day. */
function queueOf(pack, m, now) {
  const today = dohaDay(now);
  const anchor = Math.min(now - 20 * 60_000, dayStart(today) + 9.5 * HOUR);
  const yy = today.slice(2, 4);
  const items = m.queue.items.map((x, i) => {
    const openedAt = anchor - x.age * HOUR;
    const dueAt = openedAt + m.queue.sla[x.priority] * HOUR;
    const n = 10_000 + ((createHash("sha256").update(`${pack.id}:${i}:${x.title}`).digest().readUInt16LE(0) * 7) % 89_999);
    return { id: `${m.queue.prefix}-${yy}-${n}`, priority: x.priority, account: x.account, title: x.title, cause: x.cause, causeLabel: m.causes.items.find((c) => c.key === x.cause)?.label ?? null, agent: x.agent, openedAt: new Date(openedAt).toISOString(), dueAt: x.clock ? new Date(dueAt).toISOString() : null, overdue: x.clock && dueAt < now };
  });
  // The cases the live operation's critical and major alarms opened (edition-live.js), with the model's own: the most
  // urgent first, then the closest to breaching its SLA.
  const due = (x) => (x.dueAt ? Date.parse(x.dueAt) : Infinity);
  const all = [...(liveOf(pack, m, now)?.queue ?? []), ...items].sort((a, b) => PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority) || due(a) - due(b));
  const byPriority = Object.fromEntries(PRIORITIES.map((p) => [p, all.filter((x) => x.priority === p).length]));
  return { items: all, byPriority, open: all.length, overdue: all.filter((x) => x.overdue).length };
}

/** The live operation as the screens show it: the active alarms, the latest of the feed and today's counts (or null). */
function liveView(pack, m, now, feed = 25) {
  const live = liveOf(pack, m, now);
  return live ? { active: live.active, feed: live.feed.slice(0, feed), counts: live.counts } : null;
}

/** The incident at the top of the home page: the most severe live alarm when one is critical or major, else the model's. */
function incidentOf(m, live, now) {
  const top = live?.active.find((a) => a.severity === "critical" || a.severity === "major");
  if (top) return { id: top.id, title: top.title, detail: `${top.detail} · ${top.stateText}`, hoursAgo: Math.max(0.02, (now - Date.parse(top.openedAt)) / HOUR), openedAt: top.openedAt, severity: top.severity, agent: top.agentName, live: true };
  return m.incident ? { ...m.incident, openedAt: new Date(now - m.incident.hoursAgo * HOUR).toISOString() } : null;
}

function dailyOf(pack, m, now) {
  const today = dohaDay(now);
  const line = m.daily.line;
  const days = [];
  for (let i = 30; i >= 1; i--) {
    const date = dohaDay(dayStart(today) - i * DAY + 12 * HOUR);
    const r = random(`${pack.id}:day:${date}`);
    let total = Math.max(0, Math.round(m.daily.base * (weekend(date) ? 0.7 : 1) * (0.55 + r() * 0.9)));
    const spike = r() < 0.07;
    if (spike) total += Math.round(m.daily.base * (1 + r() * 1.5));
    const p = [0, 0, 0, 0];
    for (let k = 0; k < total; k++) {
      const x = r();
      p[x < 0.04 ? 0 : x < 0.22 ? 1 : x < 0.64 ? 2 : 3] += 1;
    }
    if (spike && !p[0]) p[0] = 1;
    const span = Math.max(0.0001, line.ceil - line.floor);
    const pull = line.invert ? -(spike ? line.dip * (0.7 + r() * 0.8) : 0) - p[0] * line.dip * 0.2 : spike ? line.dip * (0.7 + r()) : 0;
    const value = clamp(line.base + pull + (r() - 0.5) * span * 0.04, line.floor, line.ceil);
    days.push({ date, p1: p[0], p2: p[1], p3: p[2], p4: p[3], total: p[0] + p[1] + p[2] + p[3], line: round(value, line.decimals), spike });
  }
  const avg = (key) => round(days.reduce((s, d) => s + d[key], 0) / days.length, key === "line" ? line.decimals : 1);
  return { title: m.daily.title, bars: m.daily.bars, line: { label: line.label, unit: line.unit, decimals: line.decimals }, days, averages: { line: avg("line"), total: avg("total") }, totals: { total: days.reduce((s, d) => s + d.total, 0), p1: days.reduce((s, d) => s + d.p1, 0) } };
}

function hourlyOf(pack, m, now) {
  const end = Math.floor(now / HOUR) * HOUR;
  const h = m.hourly;
  const hours = [];
  for (let i = 23; i >= 0; i--) {
    const at = end - i * HOUR;
    const local = new Date(at + DOHA).getUTCHours();
    const r = random(`${pack.id}:hour:${at}`);
    const shape = 1 + h.line.amp * Math.sin(((local - 9) / 24) * 2 * Math.PI);
    let line = h.line.base * shape * (0.97 + r() * 0.06);
    let bars = Math.max(0, Math.round(h.bars.base * (0.4 + r() * 1.2) * (local >= 8 && local <= 20 ? 1.15 : 0.8)));
    const event = h.event && i === h.event.hoursAgo ? h.event.label : null;
    if (event) {
      bars += Math.round(h.event.bars);
      line *= h.event.line;
    }
    hours.push({ at: new Date(at).toISOString(), bars, line: round(line, h.line.decimals), event });
  }
  return { title: h.title, bars: { label: h.bars.label }, line: { label: h.line.label, unit: h.line.unit, decimals: h.line.decimals }, hours, total: hours.reduce((s, x) => s + x.bars, 0) };
}

function revenueOf(pack, m, now) {
  const months = [];
  const thisMonth = monthOf(now);
  const [y, mo] = thisMonth.split("-").map(Number);
  for (let i = 11; i >= 0; i--) {
    const d = new Date(Date.UTC(y, mo - 1 - i, 15));
    const month = d.toISOString().slice(0, 7);
    const r = random(`${pack.id}:month:${month}`);
    const value = m.revenue.base * (1 + m.revenue.trend) ** -i * (1 + m.revenue.season * Math.sin(((d.getUTCMonth() + 2) / 12) * 2 * Math.PI)) * (0.985 + r() * 0.03);
    const line = m.revenue.lineBase * (0.4 + r() * 1.3) * (r() < 0.12 ? 2.6 : 1);
    months.push({ month, mrc: Math.round(value), credits: Math.round(line) });
  }
  return { title: m.revenue.title, bar: m.revenue.bar, line: m.revenue.line, months, thisMonth: months.at(-1).mrc };
}

function pipelineOf(pack, m, now) {
  const r = random(`${pack.id}:pipeline:${dohaDay(now)}`);
  const stages = m.pipeline.stages.map(([name, count]) => [name, Math.max(0, count + Math.round((r() - 0.5) * Math.max(1, count * 0.2)))]);
  const open = stages.reduce((s, [, c]) => s + c, 0);
  return { label: m.pipeline.label, title: m.pipeline.title, meta: m.pipeline.meta, unit: m.pipeline.unit, order: stages.map(([n]) => n), stages: Object.fromEntries(stages), open, atRisk: Math.min(open, m.pipeline.atRisk), valueQar: m.pipeline.valueQar };
}

/** The headline figure moves a little through the day (the same for every console within the hour). */
function headlineOf(pack, m, now, daily, hourly, revenue) {
  const hour = Math.floor(now / HOUR);
  return m.headline.map((k, i) => {
    const r = random(`${pack.id}:kpi:${i}:${hour}`);
    const pct = k.suffix === "%";
    const drift = pct ? (r() - 0.5) * Math.min(0.06, (100 - k.value) * 0.2) : k.value * (r() - 0.5) * 0.004;
    const value = round(k.value + drift, k.decimals);
    const spark = k.spark === "daily" ? daily.days.map((d) => d.line) : k.spark === "hourly" ? hourly.hours.map((x) => x.line) : k.spark === "revenue" ? revenue.months.map((x) => x.mrc) : null;
    return { ...k, value, spark };
  });
}

/** Everything the edition's executive overview shows (GET /api/edition/overview). */
export function overview(pack, now = Date.now()) {
  const m = modelOf(pack);
  if (!m) return null;
  const queue = queueOf(pack, m, now);
  const daily = dailyOf(pack, m, now);
  const hourly = hourlyOf(pack, m, now);
  const revenue = revenueOf(pack, m, now);
  const pipeline = pipelineOf(pack, m, now);
  const causesTotal = Math.max(queue.open, Math.round(daily.totals.total * 3 * 0.9));
  const live = liveView(pack, m, now);
  const shares = m.causes.items.reduce((s, c) => s + c.share, 0) || 1;
  return {
    edition: { id: pack.id, name: pack.name, organisation: pack.brand?.name, short: pack.brand?.short, derived: !pack.model },
    scale: m.scale,
    headline: headlineOf(pack, m, now, daily, hourly, revenue),
    rings: m.rings,
    queue: { label: m.queue.label, title: m.queue.title, noun: m.queue.noun, clock: m.queue.clock, sla: m.queue.sla, ...queue },
    daily,
    hourly,
    revenue,
    pipeline,
    causes: { title: m.causes.title, meta: m.causes.meta, total: causesTotal, items: m.causes.items.map((c) => ({ key: c.key, label: c.label, color: c.color, value: Math.max(1, Math.round((c.share / shares) * causesTotal)) })) },
    accounts: m.accounts,
    incident: incidentOf(m, live, now),
    live,
    iot: m.iot,
    twin: m.twin,
    case: m.case,
    impact: m.impact,
    // With a live operation, the first question is about it (the AI reads it with query_records' alarms view).
    ask: live ? { ...m.ask, questions: ["What is failing right now, and what are the agents doing about it?", ...m.ask.questions].slice(0, 8) } : m.ask,
    eventsPerDay: Math.round(daily.averages.total + hourly.total / 3 + pipeline.open / 7 + (live ? Math.max(live.counts.raisedToday, 40) : 0)),
  };
}

/** The top bar's pulse: the first headline figure and the open queue. */
export function pulse(pack, now = Date.now()) {
  const o = overview(pack, now);
  if (!o) return null;
  const k = o.headline[0];
  return { label: k.label, value: k.value, decimals: k.decimals, prefix: k.prefix, suffix: k.suffix, unit: k.unit, open: o.queue.open, openLabel: `${o.queue.noun[1]} open`, p1: o.queue.byPriority.P1, alarms: o.live?.counts.active ?? 0, alarmsSevere: o.live ? o.live.counts.critical + o.live.counts.major : 0 };
}

/** The operations board (the home page's second tab). */
export function board(pack, now = Date.now()) {
  const m = modelOf(pack);
  if (!m) return null;
  const queue = queueOf(pack, m, now);
  const pipe = pipelineOf(pack, m, now);
  return { title: `${pack.brand?.short ?? pack.name} operations board`, queue: { title: m.queue.title, noun: m.queue.noun, clock: m.queue.clock, ...queue }, pipeline: pipe, sections: m.board, live: liveView(pack, m, now, 12) };
}

const QUEUE_COLUMNS = [["id", "ID"], ["priority", "Priority", "priority"], ["account", "Account"], ["title", "Title"], ["status", "SLA", "badge"], ["owner", "Agent"]];
const ALARM_COLUMNS = [["clock", "Raised"], ["severity", "Severity", "badge"], ["object", "On"], ["title", "Alarm"], ["owner", "Agent"], ["state", "State", "badge"]];
/** The CRM page's tabs: the model's records, then the work queue and the acronyms. */
export function recordTabs(pack) {
  const m = modelOf(pack);
  if (!m) return null;
  return [
    ...m.records.map((t) => ({ id: t.id, label: t.label, icon: t.icon, entity: t.entity, count: t.rows.length })),
    { id: "queue", label: capital(m.queue.noun[1]), icon: "clipboard", entity: "incident", count: queueOf(pack, m, Date.now()).open },
    ...(m.alarms.length ? [{ id: "alarms", label: "Alarms today", icon: "alert", entity: "msdyn_iotalert", count: liveOf(pack, m)?.counts.raisedToday ?? 0 }] : []),
    ...(m.acronyms.length ? [{ id: "glossary", label: "Acronyms", icon: "chart", entity: null, count: m.acronyms.length }] : []),
  ];
}

const matcher = (q) => {
  const words = String(q ?? "").toLowerCase().split(/\s+/).filter((w) => w.length > 1);
  return words.length ? (text) => words.every((w) => text.includes(w)) : null;
};

/** One tab's rows (search across every field). */
export function records(pack, tab, { q = "", now = Date.now(), agentName = (k) => k } = {}) {
  const m = modelOf(pack);
  if (!m) return null;
  const match = matcher(q);
  if (tab === "queue") {
    const { items } = queueOf(pack, m, now);
    const rows = items.map((x) => ({ id: x.id, priority: x.priority, account: x.account, title: x.title, status: x.overdue ? "Overdue" : x.dueAt ? "On the clock" : "No SLA", owner: agentName(x.agent), cause: x.causeLabel, openedAt: x.openedAt, dueAt: x.dueAt }));
    return { tab, label: capital(m.queue.noun[1]), entity: "incident", columns: QUEUE_COLUMNS, rows: match ? rows.filter((r) => match(JSON.stringify(r).toLowerCase())) : rows };
  }
  if (tab === "glossary") {
    const rows = m.acronyms.map(([term, meaning, note]) => ({ id: term, term, meaning, note }));
    return { tab, label: "Acronyms", entity: null, columns: [["term", "Term"], ["meaning", "Meaning"], ["note", "In practice"]], rows: match ? rows.filter((r) => match(JSON.stringify(r).toLowerCase())) : rows };
  }
  const live = liveOf(pack, m, now);
  if (tab === "alarms" && live) {
    const rows = live.today.map((a) => ({ id: a.id, clock: a.clock, severity: a.severityLabel, object: a.object, title: a.title, owner: a.agentName, state: a.stateLabel, detail: a.detail, source: a.source, affected: a.account, record: `${a.name} (${a.object})`, now: a.stateText, timeline: a.steps.map((x) => `${x.clock} ${x.text}`).join(" · "), approval: a.approval ?? "None needed", minutes: a.minutes }));
    return { tab, label: "Alarms today", entity: "msdyn_iotalert", columns: ALARM_COLUMNS, rows: match ? rows.filter((r) => match(JSON.stringify(r).toLowerCase())) : rows };
  }
  const t = m.records.find((x) => x.id === tab) ?? m.records[0];
  if (!t) return null;
  // A record an active alarm is on shows the alarm's status, and the alarm, until it clears.
  const badge = t.columns.find(([, , f]) => f === "badge")?.[0] ?? null;
  const rows = live?.onRecord.size
    ? t.rows.map((r) => {
        const a = live.onRecord.get(`${t.id}:${r.id}`);
        // _tone: the badge shows the alarm's severity (critical and major in red, the others in amber), whatever its words.
        return a ? { ...r, ...(badge ? { [badge]: a.status } : {}), alarm: `${a.id} · ${a.severityLabel} since ${a.clock}: ${a.title}`, alarmNow: a.stateText, _tone: a.severity === "critical" || a.severity === "major" ? "bad" : "warn" } : r;
      })
    : t.rows;
  return { tab: t.id, label: t.label, entity: t.entity, columns: t.columns, rows: match ? rows.filter((r) => match(JSON.stringify(r).toLowerCase())) : rows };
}

/** One record and the records that mention it (by its id or its name) in the other tabs. */
export function record(pack, tab, id, opts = {}) {
  const page = records(pack, tab, opts);
  const row = page?.rows.find((r) => String(r.id) === String(id));
  if (!row) return null;
  const keys = [row.id, row.name, row.account].filter((v) => typeof v === "string" && v.length > 2).map((v) => v.toLowerCase());
  const related = [];
  const m = modelOf(pack);
  for (const t of [...m.records.map((x) => x.id), "queue", ...(m.alarms.length ? ["alarms"] : [])]) {
    if (t === page.tab) continue;
    const other = records(pack, t, opts);
    for (const r of other?.rows ?? []) if (keys.some((k) => JSON.stringify(r).toLowerCase().includes(k))) related.push({ tab: other.tab, label: other.label, id: r.id, title: r.name ?? r.title ?? r.id });
  }
  return { tab: page.tab, label: page.label, entity: page.entity, columns: page.columns, row, related: related.slice(0, 12) };
}

export function glossary(pack) {
  const m = modelOf(pack);
  return m ? m.acronyms.map(([term, meaning, note]) => ({ term, meaning, note })) : [];
}

// ---------------- what the AI reads (query_records) ----------------

/** The read tool the AI uses in an edition with a model (Ask, the AI Orchestrator and the processes' data checks). */
export function recordsTool(pack) {
  const m = modelOf(pack);
  const tabs = m.records.map((t) => t.id);
  return {
    type: "function",
    function: {
      name: "query_records",
      description: `${pack.brand?.name ?? pack.name}'s own records, live (kept in Dynamics 365 and Microsoft Fabric): overview (the headline figures, the open ${m.queue.noun[1]} by priority, the ${m.pipeline.label.toLowerCase()}, revenue this month and the 30-day history)${m.alarms.length ? ", alarms (what the monitoring systems raised: the alarms active now, what the agents are doing about each and today's counts)" : ""}, queue (every open ${m.queue.noun[0]} with its priority, account, owner and SLA due time), ${m.records.map((t) => `${t.id} (${t.label.toLowerCase()})`).join(", ")}, board (the operations board) and glossary (the industry's acronyms). search keeps the rows that contain its words; id opens one record with what relates to it.`,
      parameters: {
        type: "object",
        properties: {
          view: { type: "string", enum: ["overview", ...(m.alarms.length ? ["alarms"] : []), "queue", ...tabs, "board", "glossary"], description: "What to read." },
          search: { type: "string", description: "Words to find in the rows (a name, an ID, a place, a status)." },
          id: { type: "string", description: "One record's ID, to open it with what relates to it." },
        },
        required: ["view"],
      },
    },
  };
}

/**
 * The tool's answer: what it read, with refs to cite (`ctx.cite`), and a visual. `helpers` brings the assistant's table
 * builder and visuals (kept here so this module has no import of the assistant).
 */
export function queryRecords(pack, args, ctx, { table, kpiTiles, barsOf, donutOf, agentName = (k) => k, now = Date.now() }) {
  const m = modelOf(pack);
  const where = `Dynamics 365 · ${pack.brand?.short ?? pack.name}`;
  const view = ["overview", "queue", "board", "glossary", ...(m.alarms.length ? ["alarms"] : []), ...m.records.map((t) => t.id)].includes(args?.view) ? args.view : "overview";
  if (view === "alarms" && !args?.id && !args?.search) {
    const live = liveOf(pack, m, now);
    const ref = ctx.cite({ label: `${where} · live alarms`, title: `${live.counts.active} alarms active now · ${live.counts.raisedToday} raised today`, detail: "From the monitoring and business systems, with what the AI agents are doing" });
    const active = live.active.map((a) => ({ id: a.id, severity: a.severityLabel, since: a.clock, on: `${a.name} (${a.object})`, alarm: ctx.data(a.title, 200), detail: ctx.data(a.detail, 260), affects: a.account, agent: a.agentName, state: a.stateLabel, now: ctx.data(a.stateText, 200), source: a.source }));
    const visual = table("Alarms active now", active.slice(0, 20).map((a) => ({ Severity: a.severity, Since: a.since, On: a.on, Alarm: a.alarm, Agent: a.agent, State: a.state })));
    return { output: { ref, counts: live.counts, active, latest: live.feed.slice(0, 10).map((e) => `${e.clock} ${e.text}`) }, rows: active.length, visual, args: "alarms" };
  }
  if (view === "overview") {
    const o = overview(pack, now);
    const ref = ctx.cite({ label: `${where} · live overview`, title: `${o.edition.organisation}: the operation now`, detail: o.scale });
    const figures = [...o.headline.map((k) => ({ label: k.label, value: `${k.prefix ?? ""}${k.value.toLocaleString("en-US", { maximumFractionDigits: k.decimals })}${k.suffix ?? ""}${k.unit ? ` ${k.unit}` : ""}`, note: k.sub })), ...o.rings.map((k) => ({ label: k.label, value: `${(k.value * 100).toFixed(1)}%`, target: `${Math.round(k.target * 100)}%`, note: k.sub }))];
    return {
      output: { ref, organisation: o.edition.organisation, scale: o.scale, figures, open: { [o.queue.noun[1]]: o.queue.open, byPriority: o.queue.byPriority, overdue: o.queue.overdue }, pipeline: { label: o.pipeline.label, open: o.pipeline.open, atRisk: o.pipeline.atRisk, valueQar: o.pipeline.valueQar, stages: o.pipeline.stages }, revenueThisMonthQar: o.revenue.thisMonth, last30Days: { [o.daily.bars]: o.daily.totals.total, [`average ${o.daily.line.label}`]: `${o.daily.averages.line}${o.daily.line.unit}` }, incident: o.incident, ...(o.live ? { alarms: { ...o.live.counts, mostSevere: o.live.active.slice(0, 5).map((a) => `${a.severityLabel} · ${a.title} (${a.object}, since ${a.clock}): ${a.stateText}`) } } : {}), largestAccounts: o.accounts.items },
      rows: 1,
      visual: kpiTiles(`${o.edition.organisation} now`, [...o.headline.map((k) => ({ label: k.label, value: k.value, format: k.suffix === "%" ? "num2" : k.decimals ? "num1" : "int", unit: k.suffix === "%" ? "%" : k.unit })), { label: o.queue.label, value: o.queue.open, tone: o.queue.byPriority.P1 ? "bad" : "info" }, ...o.rings.map((k) => ({ label: k.label, value: k.value * 100, format: "num1", unit: "%", tone: k.value >= k.target ? "ok" : "warn" }))]),
      args: "overview",
    };
  }
  if (view === "board") {
    const b = board(pack, now);
    const ref = ctx.cite({ label: `${where} · operations board`, title: b.title, detail: b.sections.map((s) => s.title).join(" · ") });
    return { output: { ref, sections: b.sections.map((s) => ({ title: s.title, columns: s.columns, rows: s.rows.map((r) => r.map((c) => (c && typeof c === "object" ? c.t : c))) })), pipeline: b.pipeline.stages }, rows: b.sections.reduce((s, x) => s + x.rows.length, 0), args: "board" };
  }
  const page = records(pack, view, { q: args?.search, now, agentName });
  if (args?.id) {
    const one = record(pack, view, String(args.id), { now, agentName });
    if (one) {
      const ref = ctx.cite({ label: `${where} · ${one.label} · ${one.row.id}`, title: one.row.name ?? one.row.title ?? one.row.term ?? one.row.id, detail: one.entity ? `Dynamics 365 table ${one.entity}` : "Glossary" });
      return { output: { ref, record: Object.fromEntries(Object.entries(one.row).filter(([k]) => !k.startsWith("_")).map(([k, v]) => [k, typeof v === "string" ? ctx.data(v, 400) : v])), related: one.related }, rows: 1, args: `${view} · ${one.row.id}` };
    }
  }
  const rows = page.rows.slice(0, 40);
  const ref = ctx.cite({ label: `${where} · ${page.label}`, title: `${rows.length} of ${page.rows.length} ${page.label.toLowerCase()}${args?.search ? ` matching “${clip(args.search, 40)}”` : ""}`, detail: page.entity ? `Dynamics 365 table ${page.entity}` : "Glossary" });
  const labels = Object.fromEntries(page.columns.map(([k, l]) => [k, l]));
  const shown = rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !k.startsWith("_")).map(([k, v]) => [labels[k] ?? k, typeof v === "string" ? ctx.data(v, 200) : v])));
  let visual = table(`${page.label}${args?.search ? ` · “${clip(args.search, 30)}”` : ""}`, shown.slice(0, 20).map((r) => Object.fromEntries(Object.entries(r).slice(0, 6))));
  if (view === "queue" && rows.length > 1) visual = donutOf(`Open ${m.queue.noun[1]} by priority`, PRIORITIES.map((p) => [p, rows.filter((r) => r.priority === p).length])) ?? visual;
  const money = page.columns.find(([, , f]) => f === "qar");
  if (money && rows.length > 2 && view !== "queue") visual = barsOf(`${page.label} by ${money[1].toLowerCase()}`, rows.map((r) => [r.name ?? r.title ?? r.id, Number(r[money[0]]) || 0]), { label: page.label, value: money[1], format: "qar" }) ?? visual;
  return { output: { ref, total: page.rows.length, ...(page.rows.length > rows.length ? { listed: `the first ${rows.length}` } : {}), rows: shown }, rows: page.rows.length, visual, args: `${view}${args?.search ? ` · “${clip(args.search, 30)}”` : ""}` };
}
