import { randomBytes } from "node:crypto";
import path from "node:path";
import { ACTOR_TYPES, auditLog, CATEGORIES, EXACT_FIELDS, OUTCOMES } from "./audit-log.js";
import { readJson, writeQueue } from "./store.js";

/**
 * Saved searches of Audit & logs (server/routes/audit-searches.js): a person keeps a view of the log (its section and
 * filters) under a name, for themselves or shared with everyone who reads the log (view.audit). At most 30 per person and
 * 100 shared; only its owner changes or deletes one, or a Global Administrator one that is shared. Every change is in the
 * audit log. Kept in data/audit-searches.json (AUDIT_SEARCHES_FILE).
 */

const FILE = process.env.AUDIT_SEARCHES_FILE || path.join(import.meta.dirname, "..", "data", "audit-searches.json");
export const MAX_PER_PERSON = 30;
export const MAX_SHARED = 100;
// Everyone's together, so the file stays small whatever happens.
const MAX_ALL = 5_000;
export const MAX_NAME = 60;
export const SEARCH_ID = /^AS-[0-9A-F]{6}$/;
const SECTIONS = new Set(["all", ...CATEGORIES.map((c) => c.id)]);
const RANGES = new Set(["any", "1h", "24h", "7d", "30d", "90d", "custom"]);
// A severity is the least level shown ("medium and above"), or that level alone (Info too) when it is exact.
const SEVERITIES = ["low", "medium", "high", "critical"];
const LEVELS = ["info", ...SEVERITIES];
// From and to of a "From – to" period: the organisation's wall time, as a datetime-local field gives it.
const WALL = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d$/;
const SOURCE = /^[a-z0-9][a-z0-9._-]{0,59}$/i;
const MAX_SOURCES = 12;
// The text filters and the most of each the log's search reads (server/audit-log.js cleanFilters).
const TEXT = { actor: 200, q: 120, correlationId: 80, target: 300, ip: 64, action: 200 };
const RANGE_WORDS = { "1h": "last hour", "24h": "last 24 hours", "7d": "last 7 days", "30d": "last 30 days", "90d": "last 90 days" };

const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const line = (value, max) =>
  String(value ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);

/** A search's name: 1 to 60 characters on one line. */
export function cleanName(value) {
  const name = line(value, 1_000);
  if (!name) throw bad("Name the search");
  if (name.length > MAX_NAME) throw bad(`A saved search's name is up to ${MAX_NAME} characters`);
  return name;
}

/** The log a search opens: "all" or a category's ID. */
export function cleanSection(value) {
  if (value == null || value === "") return "all";
  if (!SECTIONS.has(value)) throw bad("Which log? “all” or one of the audit log's categories");
  return value;
}

/**
 * The filters of a view of the log, as the page keeps them: known keys only, known values only, texts on one line and cut
 * to what the log's search reads, From and To only for a "From – to" period, and `exact` (the fields matched whole:
 * EXACT_FIELDS, each once) only for fields that have a value. Anything else is left out; a search saved before `exact`
 * reads as matching what it contains.
 */
export function cleanSearchFilters(input) {
  if (input == null) input = {};
  if (typeof input !== "object" || Array.isArray(input)) throw bad("The search's filters are not valid");
  const pick = (value, allowed) => (Array.isArray(value) ? allowed.filter((v) => value.includes(v)) : []);
  const text = (key) => (typeof input[key] === "string" ? line(input[key], TEXT[key]) : "");
  const range = RANGES.has(input.range) ? input.range : "any";
  const wall = (value) => (range === "custom" && typeof value === "string" && WALL.test(value) ? value : "");
  const sources = Array.isArray(input.sources) ? [...new Set(input.sources.filter((s) => typeof s === "string").map((s) => s.trim()))].filter((s) => SOURCE.test(s)).slice(0, MAX_SOURCES) : [];
  const asked = pick(typeof input.exact === "string" ? input.exact.split(",").map((s) => s.trim()) : input.exact, EXACT_FIELDS);
  const f = {
    range,
    from: wall(input.from),
    to: wall(input.to),
    outcomes: pick(input.outcomes, OUTCOMES),
    severity: (asked.includes("severity") ? LEVELS : SEVERITIES).includes(input.severity) ? input.severity : "",
    actor: text("actor"),
    q: text("q"),
    correlationId: text("correlationId"),
    actorKinds: pick(input.actorKinds, ACTOR_TYPES),
    sources,
    target: text("target"),
    ip: text("ip"),
    action: text("action"),
  };
  return { ...f, exact: asked.filter((field) => f[field]) };
}

/** A view of the log in a line, for the audit trail: "Sign-ins & sessions · last 7 days · outcome failure, denied". */
export function describe(section, f) {
  const exact = new Set(f.exact ?? []);
  const parts = [section === "all" ? "All activity" : (CATEGORIES.find((c) => c.id === section)?.label ?? section)];
  if (f.range === "custom") parts.push(`from ${f.from.replace("T", " ") || "the start"} to ${f.to.replace("T", " ") || "now"}`);
  else if (RANGE_WORDS[f.range]) parts.push(RANGE_WORDS[f.range]);
  if (f.outcomes.length) parts.push(`outcome ${f.outcomes.join(", ")}`);
  if (f.severity) parts.push(exact.has("severity") ? `severity ${f.severity}` : `severity ${f.severity} and above`);
  if (f.actorKinds.length) parts.push(`who is ${f.actorKinds.join(", ")}`);
  if (f.sources.length) parts.push(`module ${f.sources.join(", ")}`);
  for (const [key, word] of [["actor", "person or agent"], ["q", "text"], ["action", "action"], ["target", "target"], ["ip", "address"], ["correlationId", "reference"]]) {
    if (!f[key]) continue;
    const how = exact.has(key) ? "is" : key === "ip" ? "starts with" : key === "q" || key === "correlationId" ? "" : "contains";
    parts.push(`${word}${how ? ` ${how}` : ""} “${f[key]}”`);
  }
  return parts.join(" · ");
}

/** Whose a search is: the person's ID (their Microsoft Entra object ID), else their account name. */
const ownerOf = (identity) => line(identity?.id || identity?.upn || "", 200);
const sameName = (a, b) => a.localeCompare(b, "en", { sensitivity: "base" }) === 0;
const byName = (a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }) || a.createdAt.localeCompare(b.createdAt);

export class AuditSearches {
  #file;
  #write;
  #searches = [];
  #loading = null;

  constructor(file = FILE) {
    this.#file = file;
    this.#write = writeQueue(file, "audit-searches");
  }

  /** Reads the file once; a file that can't be read now is tried again on the next call (never overwritten meanwhile). */
  load() {
    this.#loading ??= readJson(this.#file).then(
      (data) => {
        const kept = data?.version === 1 && Array.isArray(data.searches) ? data.searches : [];
        this.#searches = kept.flatMap((s) => {
          try {
            if (!SEARCH_ID.test(s?.id) || !ownerOf({ id: s.ownerId })) return [];
            return [{ id: s.id, name: cleanName(s.name), ownerId: s.ownerId, ownerName: line(s.ownerName, 120) || s.ownerId, shared: s.shared === true, section: cleanSection(s.section), filters: cleanSearchFilters(s.filters), createdAt: String(s.createdAt ?? ""), updatedAt: String(s.updatedAt ?? s.createdAt ?? "") }];
          } catch {
            return [];
          }
        });
      },
      (error) => {
        this.#loading = null;
        throw bad(`The saved searches could not be read right now: ${error.message}`, 503);
      },
    );
    return this.#loading;
  }

  /** A person's own searches and the ones others share, by name: { mine, shared, limits }. */
  async list(identity, { admin = false } = {}) {
    await this.load();
    return this.#lists(ownerOf(identity), admin);
  }

  /** Saves a view of the log: { name, shared, section, filters } → { search, mine, shared, limits }. */
  async create(identity, input = {}, { admin = false } = {}) {
    await this.load();
    const owner = this.#owner(identity);
    const name = cleanName(input?.name);
    const section = cleanSection(input?.section);
    const filters = cleanSearchFilters(input?.filters);
    const shared = input?.shared === true;
    const mine = this.#searches.filter((s) => s.ownerId === owner);
    if (mine.length >= MAX_PER_PERSON) throw bad(`You keep ${MAX_PER_PERSON} saved searches, the most a person may: delete one first`, 409);
    if (mine.some((s) => sameName(s.name, name))) throw bad(`You already have a saved search called “${name}”`, 409);
    if (shared && this.#sharedCount() >= MAX_SHARED) throw bad(`${MAX_SHARED} searches are shared already, the most there may be: keep this one for yourself, or stop sharing another first`, 409);
    if (this.#searches.length >= MAX_ALL) throw bad("No more searches can be saved: delete some first", 409);
    const now = new Date().toISOString();
    const search = { id: this.#newId(), name, ownerId: owner, ownerName: line(identity?.name, 120) || owner, shared, section, filters, createdAt: now, updatedAt: now };
    this.#searches.push(search);
    await this.#save();
    this.#record(identity, shared ? "Saved an audit search and shared it with auditors" : "Saved an audit search", search, describe(section, filters));
    return { search: this.#view(search, owner, admin), ...this.#lists(owner, admin) };
  }

  /** Renames a search, shares it or stops sharing it, or changes its view: { name?, shared?, section?, filters? }. */
  async update(identity, id, input = {}, { admin = false } = {}) {
    await this.load();
    const owner = this.#owner(identity);
    const s = this.#editable(id, owner, admin);
    const next = { ...s };
    // What changed: [the entry's action when it is the only change, its words among others, the detail].
    const said = [];
    if (input?.name !== undefined) {
      next.name = cleanName(input.name);
      if (next.name !== s.name) {
        if (this.#searches.some((o) => o !== s && o.ownerId === s.ownerId && sameName(o.name, next.name))) throw bad(`${s.ownerId === owner ? "You already have" : `${s.ownerName} already has`} a saved search called “${next.name}”`, 409);
        said.push(["Renamed an audit search", "renamed", `from “${s.name}”`]);
      }
    }
    if (input?.section !== undefined || input?.filters !== undefined) {
      next.section = input?.section !== undefined ? cleanSection(input.section) : s.section;
      next.filters = input?.filters !== undefined ? cleanSearchFilters(input.filters) : s.filters;
      if (next.section !== s.section || JSON.stringify(next.filters) !== JSON.stringify(s.filters)) said.push(["Changed what an audit search shows", "now shows", describe(next.section, next.filters)]);
    }
    if (input?.shared !== undefined) {
      next.shared = input.shared === true;
      if (next.shared && !s.shared && this.#sharedCount() >= MAX_SHARED) throw bad(`${MAX_SHARED} searches are shared already, the most there may be: stop sharing another first`, 409);
      if (next.shared !== s.shared) said.push(next.shared ? ["Shared an audit search with auditors", "shared with auditors", ""] : ["Stopped sharing an audit search", "no longer shared", ""]);
    }
    if (!said.length) return { search: this.#view(s, owner, admin), ...this.#lists(owner, admin) };
    next.updatedAt = new Date().toISOString();
    this.#searches[this.#searches.indexOf(s)] = next;
    await this.#save();
    const action = said.length === 1 ? said[0][0] : "Changed an audit search";
    const detail = said.length === 1 ? said[0][2] || describe(next.section, next.filters) : said.map(([, words, d]) => [words, d].filter(Boolean).join(" ")).join(" · ");
    this.#record(identity, action, next, `${detail}${s.ownerId === owner ? "" : ` · ${s.ownerName}'s`}`);
    return { search: this.#view(next, owner, admin), ...this.#lists(owner, admin) };
  }

  /** Deletes a search → { deleted, mine, shared, limits }. */
  async remove(identity, id, { admin = false } = {}) {
    await this.load();
    const owner = this.#owner(identity);
    const s = this.#editable(id, owner, admin);
    this.#searches = this.#searches.filter((o) => o !== s);
    await this.#save();
    this.#record(identity, "Deleted an audit search", s, `${describe(s.section, s.filters)}${s.shared ? " · it was shared with auditors" : ""}${s.ownerId === owner ? "" : ` · ${s.ownerName}'s`}`);
    return { deleted: s.id, ...this.#lists(owner, admin) };
  }

  #owner(identity) {
    const owner = ownerOf(identity);
    if (!owner) throw bad("Sign in first: a saved search is kept for the person who saves it", 403);
    return owner;
  }

  // A search this person may change: their own, or a shared one for a Global Administrator. Another person's search that
  // isn't shared is not found (it isn't theirs to know of).
  #editable(id, owner, admin) {
    const s = SEARCH_ID.test(String(id ?? "")) ? this.#searches.find((o) => o.id === id) : null;
    if (!s || (s.ownerId !== owner && !s.shared)) throw bad("That saved search is not found: it may have been deleted", 404);
    if (s.ownerId !== owner && !admin) throw bad(`Only ${s.ownerName}, who shared it, or a Global Administrator changes or deletes this search`, 403);
    return s;
  }

  #lists(owner, admin) {
    return {
      mine: this.#searches.filter((s) => owner && s.ownerId === owner).sort(byName).map((s) => this.#view(s, owner, admin)),
      shared: this.#searches.filter((s) => s.shared && s.ownerId !== owner).sort(byName).map((s) => this.#view(s, owner, admin)),
      limits: { perPerson: MAX_PER_PERSON, shared: MAX_SHARED },
    };
  }

  #view(s, owner, admin) {
    return { ...s, filters: { ...s.filters }, canEdit: s.ownerId === owner || (admin && s.shared) };
  }

  #sharedCount() {
    return this.#searches.filter((s) => s.shared).length;
  }

  #newId() {
    for (;;) {
      const id = `AS-${randomBytes(3).toString("hex").toUpperCase()}`;
      if (!this.#searches.some((s) => s.id === id)) return id;
    }
  }

  #save() {
    return this.#write(JSON.stringify({ version: 1, searches: this.#searches }, null, 1));
  }

  #record(identity, action, s, detail) {
    const set = Object.fromEntries(Object.entries(s.filters).filter(([, v]) => (Array.isArray(v) ? v.length : v && v !== "any")));
    auditLog.record({ category: "activity", action, actor: identity, target: `Saved search “${s.name}”`, detail, source: "audit-searches", data: { searchId: s.id, shared: s.shared, section: s.section, filters: set } });
  }
}

export const auditSearches = new AuditSearches();
