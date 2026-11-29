import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { readJson, writeQueue } from "./store.js";

/**
 * Everything an administrator customizes in the app instead of in code or the deployment (Admin): each feature defines
 * a group of typed fields whose defaults are the code's own values (settings.define), and reads the values when it works
 * something out (settings.get), so a saved change applies at once. Only a Global Administrator saves them (the routes in
 * server/index.js; every change is audited) and every console is told (settings "change" → "settings.updated").
 *
 * Field types: number (min, max, integer, unit), text (max, multiline, pattern), toggle, select (options), tags (a list
 * of words; options to choose from, or a pattern), list (rows of sub-fields; unique: the sub-field no two rows share) and
 * template (wording with {{placeholders}}, checked against the ones the feature fills in).
 */

// SETTINGS_FILE: a different file for the settings (the tests use a temporary one).
export const SETTINGS_FILE = process.env.SETTINGS_FILE || path.join(import.meta.dirname, "..", "data", "settings.json");
const GROUP_ID = /^[a-z][a-z0-9-]*(\.[a-z0-9-]+){0,3}$/;
const FIELD_KEY = /^[A-Za-z][A-Za-z0-9_]{0,60}$/;
const TYPES = new Set(["number", "text", "toggle", "select", "tags", "list", "template"]);
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const PLACEHOLDER = /\{\{\s*([A-Za-z][A-Za-z0-9_.]*)\s*\}\}/g;
const bad = (message, status = 400, errors = null) => Object.assign(new Error(message), { status, ...(errors ? { errors } : {}) });
const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Plain text: no control characters, one line unless multiline, trimmed to its limit. */
function plain(value, max, multiline = false) {
  let text = String(value ?? "").replace(CONTROL, "");
  text = multiline ? text.replace(/\r\n?/g, "\n") : text.replace(/[\r\n\t]+/g, " ");
  return text.trim().slice(0, max);
}

const optionValues = (field) => (field.options ?? []).map((o) => (typeof o === "object" ? o.value : o));

/** One field's value checked and normalised: [value, error or null]. */
function checkField(field, value) {
  const name = field.label ?? field.key;
  switch (field.type) {
    case "number": {
      const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
      if (typeof n !== "number" || !Number.isFinite(n)) return [field.default, `${name}: a number`];
      if (field.integer && !Number.isInteger(n)) return [field.default, `${name}: a whole number`];
      if (field.min != null && n < field.min) return [field.default, `${name}: at least ${field.min}${field.unit ? ` ${field.unit}` : ""}`];
      if (field.max != null && n > field.max) return [field.default, `${name}: at most ${field.max}${field.unit ? ` ${field.unit}` : ""}`];
      return [n, null];
    }
    case "text":
    case "template": {
      if (value != null && typeof value !== "string") return [field.default, `${name}: text`];
      const max = field.max ?? (field.type === "template" ? 4000 : field.multiline ? 2000 : 200);
      const text = plain(value, max, field.multiline || field.type === "template");
      if (field.required && !text) return [field.default, `${name}: required`];
      if (field.pattern && text && !field.pattern.test(text)) return [field.default, `${name}: ${field.patternHelp ?? "not in the expected form"}`];
      if (field.type === "template") {
        const known = new Set(field.placeholders ?? []);
        const unknown = [...new Set([...text.matchAll(PLACEHOLDER)].map((m) => m[1]))].filter((p) => !known.has(p));
        if (unknown.length) return [field.default, `${name}: unknown placeholder${unknown.length > 1 ? "s" : ""} ${unknown.map((p) => `{{${p}}}`).join(", ")} (it can use ${[...known].map((p) => `{{${p}}}`).join(", ") || "none"})`];
      }
      return [text, null];
    }
    case "toggle":
      return typeof value === "boolean" ? [value, null] : [field.default, `${name}: on or off`];
    case "select":
      return optionValues(field).includes(value) ? [value, null] : [field.default, `${name}: one of ${optionValues(field).join(", ")}`];
    case "tags": {
      if (!Array.isArray(value)) return [field.default, `${name}: a list`];
      const allowed = field.options ? new Set(optionValues(field)) : null;
      const items = [...new Set(value.map((v) => plain(v, field.itemMax ?? 80)).filter(Boolean))];
      const wrong = items.filter((v) => (allowed && !allowed.has(v)) || (field.pattern && !field.pattern.test(v)));
      if (wrong.length) return [field.default, `${name}: ${wrong.slice(0, 3).join(", ")} ${allowed ? "not among the choices" : `not ${field.patternHelp ?? "in the expected form"}`}`];
      if (items.length > (field.max ?? 60)) return [field.default, `${name}: at most ${field.max ?? 60}`];
      return [items, null];
    }
    case "list": {
      if (!Array.isArray(value)) return [field.default, `${name}: a list`];
      if (value.length > (field.max ?? 40)) return [field.default, `${name}: at most ${field.max ?? 40} rows`];
      if (value.length < (field.min ?? 0)) return [field.default, `${name}: at least ${field.min} row${field.min === 1 ? "" : "s"}`];
      const rows = [];
      for (const [i, row] of value.entries()) {
        if (!row || typeof row !== "object" || Array.isArray(row)) return [field.default, `${name} row ${i + 1}: not a row`];
        const out = {};
        for (const sub of field.fields) {
          const [v, error] = checkField(sub, row[sub.key] ?? sub.default);
          if (error) return [field.default, `${name} row ${i + 1}: ${error}`];
          out[sub.key] = v;
        }
        rows.push(out);
      }
      if (field.unique) {
        const keys = rows.map((r) => String(r[field.unique]).toLowerCase());
        const twice = keys.find((k, i) => keys.indexOf(k) !== i);
        if (twice) return [field.default, `${name}: “${twice}” appears twice`];
      }
      return [rows, null];
    }
    default:
      return [field.default, `${name}: unknown type`];
  }
}

/** A field as the console shows it (no regular expressions, which don't travel as JSON). */
function fieldView(field) {
  const { pattern, fields, ...rest } = field;
  return { ...rest, ...(pattern ? { pattern: pattern.source } : {}), ...(fields ? { fields: fields.map(fieldView) } : {}) };
}

/** How a value reads in the audit trail. */
function shown(field, value) {
  if (field.type === "toggle") return value ? "on" : "off";
  if (field.type === "number") return `${value}${field.unit ? ` ${field.unit}` : ""}`;
  if (field.type === "select") return (field.options ?? []).find((o) => (typeof o === "object" ? o.value : o) === value)?.label ?? String(value);
  if (field.type === "tags") return value.length ? value.join(", ") : "none";
  if (field.type === "list") return `${value.length} row${value.length === 1 ? "" : "s"}`;
  const text = String(value ?? "");
  return text.length > 60 ? `“${text.slice(0, 57)}…”` : `“${text}”`;
}

class Settings extends EventEmitter {
  #groups = new Map();
  #saved = {};
  #merged = new Map();
  #write = writeQueue(SETTINGS_FILE, "settings");

  constructor() {
    super();
    // Every feature that follows its own group listens for changes: more than Node's default of ten.
    this.setMaxListeners(0);
  }

  /**
   * Defines a group: { id, title, area, description, editions (null: every edition), read ("role": anyone with a role
   * may read the values, "admin": only a Global Administrator), apply ("live", or "restart": the app applies it when it
   * starts), hidden (true: kept and applied, but not offered in Admin), fields: [{ key, label, help, type, default,
   * hidden, … }] }. A hidden field keeps its saved value and applies it; Admin doesn't show it. Returns an accessor.
   */
  define(group) {
    if (!GROUP_ID.test(group?.id ?? "")) throw new Error(`settings: bad group id ${group?.id}`);
    if (this.#groups.has(group.id)) throw new Error(`settings: group ${group.id} is defined twice`);
    const check = (fields, where) => {
      for (const f of fields) {
        if (!FIELD_KEY.test(f.key ?? "") || !TYPES.has(f.type)) throw new Error(`settings: bad field ${where}.${f.key}`);
        if (f.type === "list") check(f.fields ?? [], `${where}.${f.key}`);
        const [, error] = checkField(f, f.default);
        if (error) throw new Error(`settings: the default of ${where}.${f.key} is not valid: ${error}`);
      }
    };
    check(group.fields ?? [], group.id);
    const def = { read: "role", apply: "live", editions: null, ...group, fields: group.fields ?? [] };
    this.#groups.set(def.id, def);
    this.#merged.delete(def.id);
    return { get: () => this.get(def.id), value: (key) => this.get(def.id)[key] };
  }

  /** The group's values: the saved ones over the defaults (a copy). */
  get(id) {
    if (!this.#merged.has(id)) {
      const def = this.#groups.get(id);
      if (!def) throw new Error(`settings: no group ${id}`);
      const values = {};
      const saved = this.#saved[id]?.values ?? {};
      for (const f of def.fields) {
        if (!(f.key in saved)) {
          values[f.key] = clone(f.default);
          continue;
        }
        const [v, error] = checkField(f, saved[f.key]);
        values[f.key] = error ? clone(f.default) : v;
      }
      this.#merged.set(id, Object.freeze(values));
    }
    return clone(this.#merged.get(id));
  }

  group(id) {
    return this.#groups.get(id) ?? null;
  }

  async load() {
    const data = await readJson(SETTINGS_FILE);
    this.#saved = data?.version === 1 && data.groups && typeof data.groups === "object" ? data.groups : {};
    this.#merged.clear();
    // Whatever a feature worked out before the saved values were read is recomputed.
    for (const id of Object.keys(this.#saved)) if (this.#groups.has(id)) this.emit("change", { id, values: this.get(id) });
  }

  /** The groups a person may see (a Global Administrator: all but the hidden ones), with their fields, defaults and values. */
  view({ admin = false, edition = null } = {}) {
    const groups = [...this.#groups.values()].filter((g) => !g.hidden && (admin || g.read === "role")).map((g) => this.#groupView(g, edition));
    return { groups };
  }

  #groupView(g, edition) {
    const saved = this.#saved[g.id] ?? null;
    const all = this.get(g.id);
    // A hidden field's value stays on the server: the console never receives it.
    const shownFields = g.fields.filter((f) => !f.hidden);
    const values = Object.fromEntries(shownFields.map((f) => [f.key, all[f.key]]));
    return {
      id: g.id,
      title: g.title,
      area: g.area,
      // Shown in a tab of its area's own panel (Admin › AI control center) instead of below it.
      tab: g.tab ?? null,
      description: g.description ?? "",
      apply: g.apply,
      editions: g.editions,
      applies: !g.editions || !edition || g.editions.includes(edition),
      fields: shownFields.map(fieldView),
      values,
      changed: shownFields.filter((f) => !same(values[f.key], f.default)).map((f) => f.key),
      updatedAt: saved?.updatedAt ?? null,
      updatedBy: saved?.updatedBy ?? null,
    };
  }

  /** Saves a group's values ({ key: value }; a missing key keeps its value): the group as shown, and what changed. */
  async save(id, input, identity = null) {
    const def = this.#groups.get(id);
    if (!def) throw bad("No such settings", 404);
    if (!input || typeof input !== "object" || Array.isArray(input)) throw bad("Send the values to save");
    const before = this.get(id);
    const next = { ...before };
    const errors = [];
    for (const f of def.fields) {
      if (!(f.key in input)) continue;
      const [v, error] = checkField(f, input[f.key]);
      if (error) errors.push(error);
      else next[f.key] = v;
    }
    const unknown = Object.keys(input).filter((k) => !def.fields.some((f) => f.key === k));
    if (unknown.length) errors.push(`Unknown settings: ${unknown.slice(0, 3).join(", ")}`);
    if (!errors.length && def.validate) errors.push(...(def.validate(next) ?? []));
    if (errors.length) throw bad(errors.join(" · "), 400, errors);
    const changes = def.fields.filter((f) => !same(before[f.key], next[f.key])).map((f) => `${f.label ?? f.key}: ${shown(f, before[f.key])} → ${shown(f, next[f.key])}`);
    // Only what differs from the code's defaults is kept, so a better default in a later version still arrives.
    const values = Object.fromEntries(def.fields.filter((f) => !same(next[f.key], f.default)).map((f) => [f.key, next[f.key]]));
    this.#saved[id] = { values, updatedAt: new Date().toISOString(), updatedBy: identity?.name ?? null };
    if (!Object.keys(values).length) delete this.#saved[id];
    await this.#persist(id);
    if (changes.length) this.emit("change", { id, values: this.get(id) });
    return { group: this.#groupView(def, null), changes };
  }

  /** Back to the code's defaults. */
  async reset(id) {
    const def = this.#groups.get(id);
    if (!def) throw bad("No such settings", 404);
    const had = Boolean(this.#saved[id]);
    // Admin's reset puts back what it shows: a hidden field keeps its saved value.
    const keep = Object.fromEntries(Object.entries(this.#saved[id]?.values ?? {}).filter(([k]) => def.fields.find((f) => f.key === k)?.hidden));
    if (Object.keys(keep).length) this.#saved[id] = { ...this.#saved[id], values: keep };
    else delete this.#saved[id];
    await this.#persist(id);
    if (had) this.emit("change", { id, values: this.get(id) });
    return { group: this.#groupView(def, null), changed: had };
  }

  async #persist(id) {
    this.#merged.delete(id);
    await this.#write(JSON.stringify({ version: 1, groups: this.#saved }, null, 1));
  }
}

export const settings = new Settings();

/**
 * A group's saved values read straight from the file, before the app has started (server/config.js applies the ones a
 * service reads once, when it starts). Only what was saved; the caller checks it against its own defaults.
 */
export function savedValuesSync(id) {
  try {
    const data = JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8"));
    const values = data?.version === 1 ? data.groups?.[id]?.values : null;
    return values && typeof values === "object" ? values : {};
  } catch {
    return {};
  }
}

/** Fills a template's {{placeholders}} (one without a value comes out empty); `escape` makes each value safe for HTML. */
export function fill(template, vars = {}, escape = null) {
  return String(template ?? "").replace(PLACEHOLDER, (_all, name) => {
    const value = name.split(".").reduce((v, k) => (v == null ? v : v[k]), vars);
    if (value == null) return "";
    return escape ? escape(String(value)) : String(value);
  });
}
