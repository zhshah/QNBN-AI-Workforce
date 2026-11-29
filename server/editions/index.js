// The industry editions built on the edition kit (server/edition-kit.js): each module brings its industry pack (agents,
// people, knowledge, processes, assets, partner agents), its vocabulary, its autopilot's everyday signals and its model
// (the QNBN-style home page, operations board, Dynamics 365 records and acronyms). A module may bring only a model, for
// a pack defined elsewhere (retail, healthcare). Telecommunications keeps its own systems (server/industry-telecom.js).
// A module that cannot be loaded is left out (and said so) rather than stopping the app.

// In the order the Industry Accelerator lists them (after Hospitality and Telecommunications).
const NAMES = ["banking", "oilgas", "energy", "aviation", "manufacturing", "construction", "media", "retail", "healthcare"];

export const EDITION_ERRORS = [];
export const EDITION_MODULES = {};
// What each edition's data module (./more/<id>.js) adds: more records, work and board rows, the alarms its monitoring
// systems raise through the day and its Showcase stories. Kept apart so the module stays readable; merged into its model.
export const EDITION_MORE = {};
// Each edition's live map (./map/<id>.js): its value chain on Azure Maps, the sites, routes and what moves along them.
export const EDITION_MAPS = {};
for (const name of NAMES) {
  try {
    EDITION_MODULES[name] = (await import(`./${name}.js`)).default ?? null;
  } catch (error) {
    EDITION_MODULES[name] = null;
    EDITION_ERRORS.push(`${name}: ${error.message}`);
    console.error(`[editions] the ${name} edition could not be loaded: ${error.message}`);
  }
  try {
    EDITION_MORE[name] = (await import(`./more/${name}.js`)).default ?? null;
  } catch (error) {
    EDITION_MORE[name] = null;
    if (error.code !== "ERR_MODULE_NOT_FOUND" || !new RegExp(`more[\\\\/]${name}\\.js`).test(String(error.message))) {
      EDITION_ERRORS.push(`${name} (more): ${error.message}`);
      console.error(`[editions] the ${name} edition's data could not be loaded: ${error.message}`);
    }
  }
  if (EDITION_MODULES[name]?.model && EDITION_MORE[name]) addMore(EDITION_MODULES[name].model, EDITION_MORE[name]);
  try {
    EDITION_MAPS[name] = (await import(`./map/${name}.js`)).default ?? null;
  } catch (error) {
    EDITION_MAPS[name] = null;
    if (error.code !== "ERR_MODULE_NOT_FOUND" || !new RegExp(`map[\\\\/]${name}\\.js`).test(String(error.message))) {
      EDITION_ERRORS.push(`${name} (map): ${error.message}`);
      console.error(`[editions] the ${name} edition's map could not be loaded: ${error.message}`);
    }
  }
}

/** Merges a data module into its edition's model: rows after the model's own (an id it already has is skipped). */
export function addMore(model, more) {
  for (const [tab, rows] of Object.entries(more.records ?? {})) {
    const t = model.records?.find((x) => x.id === tab);
    if (!t || !Array.isArray(rows)) continue;
    const ids = new Set(t.rows.map((r) => r.id));
    t.rows = [...t.rows, ...rows.filter((r) => r?.id && !ids.has(r.id))];
  }
  if (Array.isArray(more.queue) && model.queue) model.queue.items = [...(model.queue.items ?? []), ...more.queue];
  for (const [title, rows] of Object.entries(more.board ?? {})) {
    const b = model.board?.find((x) => x.title === title);
    if (b && Array.isArray(rows)) b.rows = [...b.rows, ...rows];
  }
  if (Array.isArray(more.alarms)) model.alarms = more.alarms;
  if (more.showcase && typeof more.showcase === "object") model.showcase = more.showcase;
  return model;
}
