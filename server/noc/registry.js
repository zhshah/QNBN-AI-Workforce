// The NOC features (server/noc/*): each `*-routes.js` file brings its HTTP routes (and, for a stateful feature, a
// `service` with load/start/reset/events), each `*-views.js` its views of the AI's query_network tool and each
// `*-playbooks.js` the work it hands to the AI workforce (`export const playbooks = { "<area>.<action>": { label, build,
// … } }`, started as missions by server/noc/workforce.js). They are found here at startup, so a feature is added by
// adding its files. The routes are mounted with the app's own error handling and operator identity; changing routes are
// checked by Access management with the permission each route declares (server/access.js asks `nocRule`); every
// service's "change" is pushed to the consoles as noc.<name>.updated.
import { readdirSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const DIR = import.meta.dirname;
const ROUTES = [];
const VIEWS = {};
const SERVICES = [];
// By id; no prototype, so an id such as "constructor" finds nothing.
const PLAYBOOKS = Object.create(null);
const PLAYBOOK_ID = /^[a-z][a-z0-9_-]*(\.[a-z0-9][a-z0-9_-]*)+$/i;
let loaded = null;

const list = (suffix) => {
  try {
    return readdirSync(DIR).filter((f) => f.endsWith(suffix)).sort();
  } catch {
    return [];
  }
};
const toRegex = (pattern) => new RegExp(`^${pattern.replace(/[.+*?^${}()|[\]\\]/g, "\\$&").replace(/\\?:([A-Za-z_]\w*)/g, "([^/]+)")}$`);

/**
 * Adds playbooks to the AI workforce's list (what a `*-playbooks.js` file exports, or a module's own): each needs a
 * label and a `build(args, ctx)` that returns the mission's scenario; one with the same id from another source replaces
 * the first (logged). Returns how many were added.
 */
export function registerPlaybooks(map, source = "code") {
  let added = 0;
  for (const [id, p] of Object.entries(map ?? {})) {
    if (!PLAYBOOK_ID.test(id) || typeof p?.build !== "function" || !String(p.label ?? "").trim()) {
      console.warn(`[noc] ${source}: playbook ${id} without an <area>.<action> id, a label or a build function was skipped`);
      continue;
    }
    if (PLAYBOOKS[id] && PLAYBOOKS[id].source !== source) console.warn(`[noc] playbook ${id} in ${source} replaces the one from ${PLAYBOOKS[id].source}`);
    PLAYBOOKS[id] = { ...p, id, source };
    added += 1;
  }
  return added;
}

/** Reads every NOC feature's routes, services, AI views and playbooks (once). A file that fails to load is skipped and logged. */
export function loadNoc() {
  loaded ??= (async () => {
    for (const file of list("-routes.js")) {
      try {
        const mod = await import(pathToFileURL(path.join(DIR, file)).href);
        for (const r of mod.routes ?? []) {
          const method = String(r.method ?? "GET").toUpperCase();
          if (!r.path?.startsWith("/api/noc/") || typeof r.handler !== "function") {
            console.warn(`[noc] ${file}: a route without a /api/noc/ path or a handler was skipped`);
            continue;
          }
          ROUTES.push({ ...r, method, source: file, pattern: toRegex(r.path) });
        }
        if (mod.service?.name) SERVICES.push({ ...mod.service, source: file });
      } catch (error) {
        console.error(`[noc] ${file} could not be loaded: ${error.message}`);
      }
    }
    for (const file of list("-views.js")) {
      try {
        const mod = await import(pathToFileURL(path.join(DIR, file)).href);
        for (const [name, v] of Object.entries(mod.views ?? {})) {
          if (typeof v?.run !== "function") continue;
          if (VIEWS[name]) console.warn(`[noc] view ${name} in ${file} replaces the one from ${VIEWS[name].source}`);
          VIEWS[name] = { ...v, source: file };
        }
      } catch (error) {
        console.error(`[noc] ${file} could not be loaded: ${error.message}`);
      }
    }
    for (const file of list("-playbooks.js")) {
      try {
        const mod = await import(pathToFileURL(path.join(DIR, file)).href);
        registerPlaybooks(mod.playbooks, file);
      } catch (error) {
        console.error(`[noc] ${file} could not be loaded: ${error.message}`);
      }
    }
    // The most specific path first: /api/noc/otdr/cables before /api/noc/otdr/:segmentId.
    ROUTES.sort((a, b) => b.path.split("/").filter((s) => !s.startsWith(":")).length - a.path.split("/").filter((s) => !s.startsWith(":")).length);
    return { routes: ROUTES.length, views: Object.keys(VIEWS).length, services: SERVICES.length, playbooks: Object.keys(PLAYBOOKS).length };
  })();
  return loaded;
}

/** The NOC routes, services, AI views and the AI workforce's playbooks read so far (after loadNoc). */
export const nocRoutes = () => ROUTES;
export const nocServices = () => SERVICES;
export const nocViews = () => VIEWS;
export const nocPlaybooks = () => PLAYBOOKS;

/**
 * Access management's rule for a NOC route (server/access.js): the permission it declares (a function: worked out for
 * each request, e.g. a dashboard an administrator may restrict), else Dashboards and operations to read and Global
 * Administrator to change. A path no NOC route has is the Global Administrator's alone, to read as to change.
 */
export function nocRule(method, pathname) {
  const r = ROUTES.find((x) => x.method === method && x.pattern.test(pathname));
  if (!r) return { permission: "*", amount: null, label: "Platform administration" };
  const declared = typeof r.permission === "function" ? r.permission() : r.permission;
  return { permission: declared ?? (method === "GET" ? "view.operations" : "*"), amount: null, label: r.label ?? r.path };
}

/**
 * Mounts the NOC routes on the app, loads and starts their services and pushes their changes to the consoles.
 * `errorRoute` wraps a handler with the app's error handling; `operatorOf(req)` is the acting person;
 * `asOperator(req, fn)` runs `fn` as that person; `broadcast(message)` reaches every console.
 */
export async function mountNoc(app, { errorRoute, operatorOf, asOperator, broadcast }) {
  const summary = await loadNoc();
  for (const r of ROUTES) {
    const ctxOf = (req) => ({ by: operatorOf(req)?.name ?? null, asOperator: (fn) => asOperator(req, fn) });
    const verb = r.method.toLowerCase();
    if (!["get", "post", "put", "patch", "delete"].includes(verb)) continue;
    if (r.html) {
      app[verb](r.path, async (req, res) => {
        try {
          const html = await r.handler(req, ctxOf(req));
          res.set("Cache-Control", "no-store").type("html").send(String(html ?? ""));
        } catch (error) {
          res.status(error.status ?? 500).type("text").send(error.message);
        }
      });
    } else if (r.file) {
      app[verb](r.path, async (req, res) => {
        try {
          const f = await r.handler(req, ctxOf(req));
          if (!f?.buffer) return res.status(404).json({ error: "Not found" });
          res.set({ "Cache-Control": "no-store", "Content-Type": f.contentType ?? "application/octet-stream", "Content-Disposition": `attachment; filename="${String(f.filename ?? "download").replace(/["\\\r\n]/g, "")}"` }).send(f.buffer);
        } catch (error) {
          res.status(error.status ?? 500).json({ error: error.message });
        }
      });
    } else {
      app[verb](r.path, errorRoute((req) => r.handler(req, ctxOf(req))));
    }
  }
  for (const s of SERVICES) {
    try {
      await s.load?.();
    } catch (error) {
      console.error(`[noc] ${s.name} could not load its state: ${error.message}`);
    }
    s.events?.on?.("change", () => broadcast({ type: `noc.${s.name}.updated` }));
    try {
      s.start?.();
    } catch (error) {
      console.error(`[noc] ${s.name} could not start: ${error.message}`);
    }
  }
  console.log(`[noc] ${summary.routes} routes, ${summary.services} services, ${summary.views} AI views and ${summary.playbooks} workforce playbooks`);
  return summary;
}
