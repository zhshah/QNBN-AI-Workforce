import { EventEmitter } from "node:events";
import path from "node:path";
import { readJson, writeQueue } from "./store.js";

/**
 * The home page's dashboards as an administrator names them and decides who sees them (Admin › Dashboards). Network
 * today, the Telecommunications edition's home page, has the executive overview, a view for each leader (the CEO's, the
 * CTO's, the planning manager's) and the network operations board. Each tab can be renamed, and each has a permission of
 * its own in Access management (dashboard.<tab>): a restricted tab is shown, and its data served, only to people whose
 * role includes that permission (its built-in role, or a custom one); an open tab to everyone who sees the dashboards.
 */

// DASHBOARDS_FILE: a different file for the names and restrictions (the tests use a temporary one).
const FILE = process.env.DASHBOARDS_FILE || path.join(import.meta.dirname, "..", "data", "dashboards.json");
const OPEN = "view.operations";
const LABEL = /^[\p{L}\p{N}][\p{L}\p{N} &/'()+.,:·-]{0,39}$/u;
const line = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const bad = (message, status = 400) => Object.assign(new Error(message), { status });

export const DASHBOARD_PAGES = [{ id: "network-today", name: "Network today", edition: "telecom", view: "dashboard" }];

/**
 * The tabs, with the names and restrictions they start with. `role`: a built-in role opens it (Access management).
 * `data`: what its permission protects on the server besides the tab itself.
 */
export const DASHBOARD_TABS = [
  { id: "overview", page: "network-today", label: "Executive overview", sub: "The business and its AI workforce, live", restricted: false, role: false, what: "the business and its AI workforce, live", data: "the same figures the operations pages show" },
  { id: "executive", page: "network-today", label: "CEO", sub: "Business, customers, the board", restricted: true, role: true, what: "the business, customers, revenue assurance and the board pack", data: "the CEO brief, client health, revenue assurance and the board pack" },
  { id: "technology", page: "network-today", label: "CTO", sub: "Technology & resilience", restricted: true, role: true, what: "technology, resilience, security posture and the CTO brief", data: "the technology view and the CTO brief" },
  { id: "planning", page: "network-today", label: "Planning & growth", sub: "Capacity · risk · rollout", restricted: true, role: true, what: "capacity, shared-route risk, rollout and the pipeline needing new build", data: "the planning summary" },
  { id: "board", page: "network-today", label: "Network operations board", sub: "Faults · orders · clients · digging", restricted: false, role: false, what: "faults, orders, clients and digging, with the NOC video wall", data: "the same figures the operations pages show" },
];
const TAB = Object.fromEntries(DASHBOARD_TABS.map((t) => [t.id, t]));
export const DASHBOARD_PERMISSION_KEYS = DASHBOARD_TABS.map((t) => `dashboard.${t.id}`);

class Dashboards extends EventEmitter {
  #stored = { tabs: {}, updatedAt: null, updatedBy: null };
  #write = writeQueue(FILE, "dashboards");

  async load() {
    const data = await readJson(FILE);
    if (data?.version === 1 && data.tabs && typeof data.tabs === "object") this.#stored = { tabs: data.tabs, updatedAt: data.updatedAt ?? null, updatedBy: data.updatedBy ?? null };
  }

  /** One tab as it is now: its name, the line under it, whether it is restricted and the permission that opens it. */
  tab(id) {
    const base = TAB[id];
    if (!base) return null;
    const own = this.#stored.tabs[id] ?? {};
    const restricted = typeof own.restricted === "boolean" ? own.restricted : base.restricted;
    return {
      id,
      page: base.page,
      pageName: DASHBOARD_PAGES.find((p) => p.id === base.page)?.name ?? base.page,
      label: own.label || base.label,
      sub: own.sub ?? base.sub,
      defaultLabel: base.label,
      defaultSub: base.sub,
      restricted,
      defaultRestricted: base.restricted,
      // The dashboard's own permission (Access management), and the one that opens it while it is not restricted.
      own: `dashboard.${id}`,
      permission: restricted ? `dashboard.${id}` : OPEN,
      role: base.role ? `dashboard-${id}` : null,
      what: base.what,
      data: base.data,
    };
  }

  label(id) {
    return this.tab(id)?.label ?? id;
  }

  /** The permission a person needs for a tab and its data: its own while restricted, else the dashboards' (view.operations). */
  permissionFor(id) {
    return this.tab(id)?.permission ?? OPEN;
  }

  view() {
    return {
      pages: DASHBOARD_PAGES.map((p) => ({ ...p, tabs: DASHBOARD_TABS.filter((t) => t.page === p.id).map((t) => this.tab(t.id)) })),
      open: OPEN,
      updatedAt: this.#stored.updatedAt,
      updatedBy: this.#stored.updatedBy,
    };
  }

  /** Saves names and restrictions ({ tabs: { <id>: { label, sub, restricted } } }); a blank name goes back to the default. */
  async save(input, identity) {
    const tabs = input?.tabs;
    if (!tabs || typeof tabs !== "object" || Array.isArray(tabs)) throw bad("Send { tabs: { <tab>: { label, sub, restricted } } }");
    const errors = [];
    const next = {};
    for (const [id, value] of Object.entries(tabs)) {
      const base = TAB[id];
      if (!base) {
        errors.push(`Unknown dashboard tab “${line(id, 30)}”`);
        continue;
      }
      const label = line(value?.label, 60);
      const sub = line(value?.sub, 120);
      if (label && !LABEL.test(label)) errors.push(`${base.label}: a name of 1 to 40 letters, digits, spaces or & / ' ( ) + . , : · -`);
      if (sub.length > 80) errors.push(`${base.label}: the line under the name can be up to 80 characters`);
      const own = {};
      if (label && label !== base.label) own.label = label;
      if (value && "sub" in value && sub !== base.sub) own.sub = sub;
      if (typeof value?.restricted === "boolean" && value.restricted !== base.restricted) own.restricted = value.restricted;
      if (Object.keys(own).length) next[id] = own;
    }
    if (errors.length) throw Object.assign(bad(errors.join(" · ")), { errors });
    const names = DASHBOARD_TABS.map((t) => (next[t.id]?.label ?? t.label).toLowerCase());
    if (new Set(names).size < names.length) throw Object.assign(bad("Two tabs can't have the same name"), { errors: ["Two tabs can't have the same name"] });
    const before = this.view();
    this.#stored = { tabs: next, updatedAt: new Date().toISOString(), updatedBy: identity?.name ?? null };
    await this.#save();
    this.emit("change", { before, after: this.view() });
    return this.view();
  }

  async reset(identity) {
    const before = this.view();
    this.#stored = { tabs: {}, updatedAt: new Date().toISOString(), updatedBy: identity?.name ?? null };
    await this.#save();
    this.emit("change", { before, after: this.view() });
    return this.view();
  }

  /** What changed between two views, in words (for the audit trail). */
  static changes(before, after) {
    const list = [];
    const old = Object.fromEntries(before.pages.flatMap((p) => p.tabs).map((t) => [t.id, t]));
    for (const t of after.pages.flatMap((p) => p.tabs)) {
      const was = old[t.id];
      if (!was) continue;
      if (was.label !== t.label) list.push(`“${was.label}” renamed “${t.label}”`);
      if (was.sub !== t.sub) list.push(`${t.label}: new line under the name`);
      if (was.restricted !== t.restricted) list.push(`${t.label}: ${t.restricted ? "restricted to its permission" : "open to everyone who sees the dashboards"}`);
    }
    return list;
  }

  #save() {
    return this.#write(JSON.stringify({ version: 1, ...this.#stored }, null, 1));
  }
}

export const dashboards = new Dashboards();
export const dashboardChanges = Dashboards.changes;
