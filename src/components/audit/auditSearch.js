/**
 * Searching Audit & logs, in plain functions (no React; tested in test/audit-searches.test.mjs): the log's filters and
 * the API's query for them, the chips of the filters in use, the quick searches, the filters another page stages or a
 * saved search keeps, and what a summary's row narrows the log to. The page's times are the organisation's own
 * (its time zone); the API's are ISO instants.
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

// ---------- time in the organisation's time zone ----------

const formats = new Map();
/** An Intl formatter in `timeZone` (the runtime's own zone if it doesn't know that one), made once and reused. */
export function zonedFormat(timeZone, options) {
  const key = `${timeZone}|${JSON.stringify(options)}`;
  let f = formats.get(key);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat("en-GB", { timeZone, ...options });
    } catch {
      f = new Intl.DateTimeFormat("en-GB", options);
    }
    formats.set(key, f);
  }
  return f;
}
const at = (iso) => (iso instanceof Date ? iso : new Date(iso));
const valid = (iso) => iso != null && iso !== "" && Number.isFinite(at(iso).getTime());

// Wall time in a zone minus UTC, at an instant.
function zoneOffset(ms, timeZone) {
  const parts = Object.fromEntries(zonedFormat(timeZone, { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour) % 24, Number(parts.minute), Number(parts.second)) - Math.floor(ms / 1000) * 1000;
}

/** "2026-11-27T14:30" (a datetime-local value) as wall time in `timeZone` → an ISO instant; null if it is not one. */
export function zonedToIso(local, timeZone) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(local ?? ""));
  if (!m) return null;
  const wall = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
  const first = wall - zoneOffset(wall, timeZone);
  return new Date(wall - zoneOffset(first, timeZone)).toISOString();
}

/** An instant as a datetime-local value ("2026-11-27T14:30") in `timeZone`. */
export function isoToZoned(iso, timeZone) {
  if (!valid(iso)) return "";
  const ms = at(iso).getTime();
  return new Date(ms + zoneOffset(ms, timeZone)).toISOString().slice(0, 16);
}

// ---------- the filters ----------

/** The log's time filter: any time, a period up to now, or from and to (the organisation's wall time). */
export const ENTRY_RANGES = [
  { id: "any", label: "Any time" },
  { id: "1h", label: "Last hour", ms: HOUR },
  { id: "24h", label: "Last 24 hours", ms: DAY },
  { id: "7d", label: "Last 7 days", ms: 7 * DAY },
  { id: "30d", label: "Last 30 days", ms: 30 * DAY },
  { id: "90d", label: "Last 90 days", ms: 90 * DAY },
  { id: "custom", label: "From – to" },
];

export const SEVERITY_FILTERS = [
  { value: "", label: "Any severity" },
  { value: "low", label: "Low and above" },
  { value: "medium", label: "Medium and above" },
  { value: "high", label: "High and above" },
  { value: "critical", label: "Critical only" },
];

const OUTCOME_IDS = ["success", "failure", "denied", "info"];
const OUTCOME_WORDS = { success: "Success", failure: "Failure", denied: "Refused", info: "Info" };
/** Who an entry names (server/audit-log.js ACTOR_TYPES), in the order the filters show them. */
export const ACTOR_KIND_IDS = ["person", "agent", "system", "service", "external", "key", "partner", "anonymous"];
// The severity filter is a least level ("medium and above"); an exact one is that level alone, Info included.
const SEVERITY_IDS = ["low", "medium", "high", "critical"];
const SEVERITY_LEVELS = ["info", ...SEVERITY_IDS];
const SEVERITY_WORDS = { info: "Info", low: "Low", medium: "Medium", high: "High", critical: "Critical" };
/**
 * The filters that can match a whole value (server/audit-log.js EXACT_FIELDS): a summary's row, or a report's, opens
 * exactly its own entries. The others contain what is typed (an address starts with it).
 */
export const EXACT_FIELDS = ["actor", "action", "target", "ip", "severity"];
const RANGE_IDS = new Set(ENTRY_RANGES.map((r) => r.id));
// A module's name as the log records it (server/audit-log.js SOURCE); the API takes up to 12.
const SOURCE = /^[a-z0-9][a-z0-9._-]{0,59}$/i;
const MAX_SOURCES = 12;
const WALL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

export const EMPTY_FILTERS = { range: "any", from: "", to: "", outcomes: [], severity: "", actor: "", q: "", correlationId: "", actorKinds: [], sources: [], target: "", ip: "", action: "", exact: [] };

/** The filters typed into a field (applied a moment later), and the most of each the server reads. */
export const TEXT_FILTERS = { actor: 200, q: 120, correlationId: 80, target: 300, ip: 64, action: 200 };
/** The filters of the Advanced filters panel. */
export const ADVANCED_KEYS = ["actorKinds", "sources", "action", "target", "ip", "correlationId"];

const text = (value) => (typeof value === "string" ? value.trim() : "");
const list = (value) => (Array.isArray(value) ? value : []);
const given = (value) => (typeof value === "string" ? value.split(",").map((s) => s.trim()) : list(value));

/** The fields matched exactly: those `exact` names that have a value (in EXACT_FIELDS' order). */
export const exactOf = (f = {}) => EXACT_FIELDS.filter((field) => given(f.exact).includes(field) && (field === "severity" ? Boolean(f.severity) : Boolean(text(f[field]))));

/** `exact` without some fields (a field typed into, or a choice changed, contains or reads "and above" again). */
export const withoutExact = (f, ...fields) => list(f?.exact).filter((field) => !fields.includes(field));

/** "Medium only": an exact severity's name in the severity choice. */
export const severityOnly = (level) => `${SEVERITY_WORDS[level] ?? level} only`;

/** Whether any filter narrows the log (an object from before the newer filters counts too). */
export const filtersActive = (f = {}) => Boolean((f.range && f.range !== "any") || list(f.outcomes).length || f.severity || list(f.actorKinds).length || list(f.sources).length || Object.keys(TEXT_FILTERS).some((k) => text(f[k])));

/** How many of the Advanced filters panel's filters are set (each person type and module counts). */
export const advancedCount = (f = {}) => list(f.actorKinds).length + list(f.sources).length + ["action", "target", "ip", "correlationId"].filter((k) => text(f[k])).length;

/** The API's query for a section ("all" or a category) and the filters; `now` fixes "the last 24 hours" for paging. */
export function paramsOf(filters, section, timeZone, now = Date.now()) {
  const f = filters ?? {};
  const range = ENTRY_RANGES.find((r) => r.id === f.range);
  let from = range?.ms ? new Date(now - range.ms).toISOString() : null;
  let to = null;
  if (f.range === "custom") {
    from = zonedToIso(f.from, timeZone);
    to = zonedToIso(f.to, timeZone);
  }
  return {
    category: section && section !== "all" && section !== "overview" ? section : null,
    outcome: list(f.outcomes),
    severity: f.severity || null,
    from,
    to,
    actor: text(f.actor) || null,
    q: text(f.q) || null,
    correlationId: text(f.correlationId) || null,
    actorKind: list(f.actorKinds),
    source: list(f.sources),
    target: text(f.target) || null,
    ip: text(f.ip) || null,
    action: text(f.action) || null,
    exact: exactOf(f),
  };
}

/**
 * A filter object as the page keeps it, from anything (a saved search, another page's stage, an older object): known
 * keys only, known values only, each text cut to what the server reads, `exact` only for fields that have a value.
 * From and to stay as they are (a datetime-local value each), so the From – to period comes back as it was when the
 * time is changed back.
 */
export function normalizeFilters(input) {
  const f = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const pick = (value, allowed) => {
    const chosen = Array.isArray(value) ? value : [];
    return allowed.filter((v) => chosen.includes(v));
  };
  const cut = (value, max) =>
    typeof value === "string"
      ? value
          .replace(/[\u0000-\u001f\u007f]/g, " ")
          .trim()
          .slice(0, max)
      : "";
  const exactSeverity = given(f.exact).includes("severity");
  const out = {
    range: RANGE_IDS.has(f.range) ? f.range : "any",
    from: typeof f.from === "string" && WALL.test(f.from) ? f.from : "",
    to: typeof f.to === "string" && WALL.test(f.to) ? f.to : "",
    outcomes: pick(f.outcomes, OUTCOME_IDS),
    severity: (exactSeverity ? SEVERITY_LEVELS : SEVERITY_IDS).includes(f.severity) ? f.severity : "",
    actor: cut(f.actor, TEXT_FILTERS.actor),
    q: cut(f.q, TEXT_FILTERS.q),
    correlationId: cut(f.correlationId, TEXT_FILTERS.correlationId),
    actorKinds: pick(f.actorKinds, ACTOR_KIND_IDS),
    sources: [...new Set(list(f.sources).filter((s) => typeof s === "string" && SOURCE.test(s.trim())).map((s) => s.trim()))].slice(0, MAX_SOURCES),
    target: cut(f.target, TEXT_FILTERS.target),
    ip: cut(f.ip, TEXT_FILTERS.ip),
    action: cut(f.action, TEXT_FILTERS.action),
  };
  return { ...out, exact: exactOf({ ...out, exact: f.exact }) };
}

/** Whether two filter objects find the same entries; `period: false` leaves the time out. */
export function sameFilters(a, b, { period = true } = {}) {
  const x = normalizeFilters(a);
  const y = normalizeFilters(b);
  if (period && (x.range !== y.range || (x.range === "custom" && (x.from !== y.from || x.to !== y.to)))) return false;
  const sorted = (v) => [...v].sort().join("\n");
  return ["outcomes", "actorKinds", "sources", "exact"].every((k) => sorted(x[k]) === sorted(y[k])) && ["severity", ...Object.keys(TEXT_FILTERS)].every((k) => x[k] === y[k]);
}

// ---------- the chips of the filters in use ----------

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "27 Nov, 14:30" from a datetime-local value (already the organisation's wall time). */
export function wallText(local) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(String(local ?? ""));
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1] ?? m[2]}, ${m[4]}:${m[5]}` : "";
}

/** The period in words: "Last 7 days", "27 Nov, 14:30 – 28 Nov, 09:00", "From 27 Nov, 14:30"; "" for any time. */
export function periodText(filters) {
  const f = filters ?? {};
  if (f.range !== "custom") return f.range && f.range !== "any" ? (ENTRY_RANGES.find((r) => r.id === f.range)?.label ?? "") : "";
  const from = wallText(f.from);
  const to = wallText(f.to);
  if (from && to) return `${from} – ${to}`;
  if (from) return `From ${from}`;
  if (to) return `Until ${to}`;
  return "From – to";
}

/**
 * The filters in use, one chip each (a list gives one per value), in the toolbar's order: [{ key, field, value, prefix,
 * text, label, exact }]. A filter matched exactly reads "Action is “Exported the audit log”" (a severity: "Severity:
 * Medium"); one that contains what was typed reads "Action: Export". `words.kind(id)` names a type of actor.
 */
export function chipsOf(filters, words = {}) {
  const f = normalizeFilters(filters);
  const kind = words.kind ?? ((id) => id);
  const exact = new Set(f.exact);
  const chips = [];
  const add = (key, field, value, prefix, chipText) => chips.push({ key, field, value, prefix, text: chipText, label: prefix ? `${prefix}: ${chipText}` : chipText, exact: exact.has(field) });
  // An exact text filter: "<name> is “<value>”".
  const say = (field, name, value, contains = value) => {
    if (!exact.has(field)) return add(field, field, value, name, contains);
    chips.push({ key: field, field, value, prefix: `${name} is`, text: `“${value}”`, label: `${name} is “${value}”`, exact: true });
  };
  if (f.range !== "any") add("range", "range", f.range, "", periodText(f));
  for (const o of f.outcomes) add(`outcome:${o}`, "outcomes", o, "Outcome", OUTCOME_WORDS[o]);
  if (f.severity) add("severity", "severity", f.severity, "Severity", exact.has("severity") ? SEVERITY_WORDS[f.severity] : (SEVERITY_FILTERS.find((s) => s.value === f.severity)?.label ?? f.severity));
  if (f.actor) say("actor", exact.has("actor") ? "Person or agent" : "Who", f.actor);
  if (f.q) add("q", "q", f.q, "Text", f.q);
  for (const k of f.actorKinds) add(`kind:${k}`, "actorKinds", k, "Who is", kind(k));
  for (const s of f.sources) add(`source:${s}`, "sources", s, "Module", s);
  if (f.action) say("action", "Action", f.action);
  if (f.target) say("target", "Target", f.target);
  if (f.ip) say("ip", "Address", f.ip, `${f.ip}*`);
  if (f.correlationId) add("correlationId", "correlationId", f.correlationId, "Reference", f.correlationId);
  return chips;
}

/** The filters without one chip's filter (the rest as they were; an exact field is no longer exact). */
export function withoutChip(filters, chip) {
  const f = { ...EMPTY_FILTERS, ...filters };
  if (chip.field === "range") return { ...f, range: "any" };
  if (Array.isArray(EMPTY_FILTERS[chip.field])) return { ...f, [chip.field]: list(f[chip.field]).filter((v) => v !== chip.value) };
  return { ...f, [chip.field]: "", exact: withoutExact(f, chip.field) };
}

/** A view of the log in a line: its section, then each filter ("All activity · Last 7 days · Outcome: Failure"). */
export function describeSearch(section, filters, words = {}) {
  const where = words.section?.(section) ?? (section === "all" ? "All activity" : section);
  const chips = chipsOf(filters, words);
  return [where, ...(chips.length ? chips.map((c) => c.label) : ["every entry"])].join(" · ");
}

// ---------- quick searches ----------

/**
 * One click each, on top of the period in use: a section (a category's log, or "all") and the filters that find it.
 * Key Vault's own module records its keys and checks as "secrets" (server/secrets.js).
 */
export const QUICK_SEARCHES = [
  { id: "failed-sign-ins", label: "Failed sign-ins", section: "signin", filters: { outcomes: ["failure", "denied"] }, hint: "Sign-ins that failed or were refused" },
  { id: "refused", label: "Refused requests", section: "security", filters: { outcomes: ["denied"] }, hint: "Requests refused: not signed in, a permission missing, another site" },
  { id: "high", label: "High and critical", section: "all", filters: { severity: "high" }, hint: "Every entry of high or critical severity" },
  { id: "privileged", label: "Privileged changes", section: "access", filters: { q: "Global Administrator" }, hint: "Access changes that name Global Administrator" },
  { id: "settings", label: "Settings changes", section: "admin", filters: {}, hint: "Every administration change: settings, integrations, pages, processes and agents" },
  { id: "secrets", label: "Key Vault and secrets", section: "all", filters: { sources: ["secrets"] }, hint: "Keys and secrets set, replaced or removed in Key Vault, and its access checks" },
  { id: "agent-failures", label: "AI agent failures", section: "agent", filters: { outcomes: ["failure"] }, hint: "What AI agents did that failed" },
  { id: "exports", label: "Exports and downloads", section: "data", filters: { action: "Export" }, hint: "Data taken out of the platform: the audit log, reports and other exports" },
  { id: "external", label: "Other organisations", section: "all", filters: { actorKinds: ["external"] }, hint: "What people of other organisations did" },
];

/** The filters a quick search sets: its own, on top of the period of `filters`. */
export function quickFilters(quick, filters = {}) {
  return { ...EMPTY_FILTERS, range: RANGE_IDS.has(filters.range) ? filters.range : "any", from: filters.from ?? "", to: filters.to ?? "", ...quick.filters };
}

/** The quick search that the section and filters are (whatever the period), or null. */
export function quickMatch(section, filters) {
  return QUICK_SEARCHES.find((quick) => quick.section === section && sameFilters(quickFilters(quick, filters), filters, { period: false })) ?? null;
}

// ---------- from another page, or a saved search ----------

/** Whether a section names a log ("all", or a category's ID in `categories`). */
export const knownSection = (section, categories) => section === "all" || list(categories).includes(section);

/**
 * The filters another page staged (stageAuditFilters in auditStage.js): its ISO times become the log's own From – to in
 * the organisation's time zone, to the minute (the start rounded down, the end up, so no entry of the period is lost).
 */
export function filtersFromStage(input, timeZone) {
  const s = input && typeof input === "object" ? input : {};
  const f = normalizeFilters({ ...s, range: "any", from: "", to: "" });
  const minute = (iso, up) => {
    const t = typeof iso === "string" ? Date.parse(iso) : Number.NaN;
    if (!Number.isFinite(t)) return "";
    return isoToZoned(new Date((up ? Math.ceil(t / 60_000) : Math.floor(t / 60_000)) * 60_000), timeZone);
  };
  const from = minute(s.fromIso, false);
  const to = minute(s.toIso, true);
  return from || to ? { ...f, range: "custom", from, to } : f;
}

// ---------- the summary: grouped counts, and what a row narrows to ----------

/** What the summary groups by (GET /api/audit/aggregate?by=): its column's name, and a group in words. */
export const GROUP_BY = [
  { id: "actor", label: "Person or agent", one: "person or agent", many: "people and agents" },
  { id: "action", label: "Action", one: "action", many: "actions" },
  { id: "target", label: "Target", one: "target", many: "targets" },
  { id: "source", label: "Module", one: "module", many: "modules" },
  { id: "ip", label: "Address", one: "address", many: "addresses" },
  { id: "outcome", label: "Outcome", one: "outcome", many: "outcomes" },
  { id: "severity", label: "Severity", one: "severity", many: "severities" },
  { id: "day", label: "Day", one: "day", many: "days" },
  { id: "hour", label: "Hour", one: "hour", many: "hours" },
];
/** The groups a summary reads (the busiest first). */
export const SUMMARY_TOP = 100;
/** Hours over at most this many days (beyond, the day is the unit). */
export const MAX_HOUR_DAYS = 14;

/** Why a summary can't be read for these query parameters (hours over a long or open period), or null. */
export function summaryLimit(by, params, now = Date.now()) {
  if (by !== "hour") return null;
  const from = Date.parse(params?.from ?? "");
  const to = params?.to ? Date.parse(params.to) : now;
  if (!Number.isFinite(from) || !Number.isFinite(to) || to - from > MAX_HOUR_DAYS * DAY) return `Grouping by the hour needs a period of ${MAX_HOUR_DAYS} days or less.`;
  return null;
}

/**
 * What names a summary's person or agent exactly (an exact actor filter matches a name or an account): their account,
 * unless another group of the same type has it too (a preview as a colleague is recorded under the previewer's
 * account, with another name), then their name.
 */
function actorValue(row, rows) {
  const same = (a, b) => Boolean(a) && Boolean(b) && String(a).toLowerCase() === String(b).toLowerCase();
  const others = list(rows).filter((r) => r && r.key !== row.key && (r.kind ?? null) === (row.kind ?? null));
  const shared = (value) => others.some((r) => same(r.upn, value) || same(r.name, value));
  if (row.upn && (!row.name || !shared(row.upn) || shared(row.name))) return row.upn;
  return row.name || row.label || "";
}

/**
 * The filters a summary's row narrows the log to, exactly its own entries: its person or agent (and their type), its
 * action, target or address (each matched whole), its module, outcome or severity (that level alone, Info too), or its
 * day or hour as From – to. `rows` are the summary's other groups (to tell people and agents apart).
 */
export function drillFilters(filters, by, row, timeZone, rows = []) {
  const f = { ...EMPTY_FILTERS, ...filters };
  const key = String(row?.key ?? "");
  const cut = (value, field) => String(value ?? "").slice(0, TEXT_FILTERS[field]);
  const exactly = (field) => EXACT_FIELDS.filter((x) => x === field || list(f.exact).includes(x));
  switch (by) {
    case "actor":
      return { ...f, actor: cut(actorValue(row, rows), "actor"), actorKinds: row.kind && ACTOR_KIND_IDS.includes(row.kind) ? [row.kind] : list(f.actorKinds), exact: exactly("actor") };
    case "action":
    case "target":
    case "ip":
      return { ...f, [by]: cut(key, by), exact: exactly(by) };
    case "source":
      return { ...f, sources: [key] };
    case "outcome":
      return OUTCOME_IDS.includes(key) ? { ...f, outcomes: [key] } : f;
    case "severity":
      return SEVERITY_LEVELS.includes(key) ? { ...f, severity: key, exact: exactly("severity") } : f;
    case "day":
    case "hour": {
      const start = Date.parse(key);
      if (!Number.isFinite(start)) return f;
      return { ...f, range: "custom", from: isoToZoned(new Date(start), timeZone), to: isoToZoned(new Date(start + (by === "hour" ? HOUR : DAY)), timeZone) };
    }
    default:
      return f;
  }
}
