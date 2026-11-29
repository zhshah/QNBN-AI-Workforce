import { access, addRules } from "../access.js";
import { definitionOf, designer, KEEP_VERSIONS, savingAs, triggerText } from "../designer.js";
import { designerSchedule } from "../designer-schedule.js";
import { designerEvents } from "../designer-events.js";
import { designerWatch } from "../designer-watch.js";

/**
 * Designer › a process's versions: every save keeps one (the last 25, server/designer.js), anyone with a role sees them
 * and what each was, and restoring one saves it again as a new version ("Design processes"; audited). And where a
 * process's trigger stands: its schedule's next slot, its event trigger's last starts, its records' last look.
 */

const SCENARIO = /^SC-[0-9A-F]{6}$/;
const VERSION = /^\d{1,6}$/;

addRules({
  changing: [["POST", /^\/api\/designer\/scenarios\/SC-[0-9A-F]{6}\/versions\/\d{1,6}\/restore$/, "designer.processes", "Restore an earlier version of a designed process (saved as a new version)"]],
  reads: [
    [/^\/api\/designer\/scenarios\/SC-[0-9A-F]{6}\/versions(\/\d{1,6})?$/, "role", "A designed process's earlier versions"],
    [/^\/api\/designer\/scenarios\/SC-[0-9A-F]{6}\/trigger$/, "role", "Where a designed process's trigger stands"],
  ],
});

const notFound = (what) => Object.assign(new Error(what), { status: 404 });
/** The process a request names, or a 404. */
function scenarioOf(req) {
  const id = String(req.params.id ?? "");
  const scenario = SCENARIO.test(id) ? designer.scenario(id) : null;
  if (!scenario) throw notFound("Scenario not found");
  return scenario;
}
const versionOf = (req) => {
  const v = String(req.params.version ?? "");
  if (!VERSION.test(v)) throw notFound("That version is not kept");
  return Number(v);
};
// A save of a process from the Designer (server/index.js), whose route does not pass the person on.
const SAVES = [/^\/api\/designer\/scenarios$/, /^\/api\/designer\/scenarios\/SC-[0-9A-F]{6}$/];
const isSave = (req) => ["POST", "PUT"].includes(req.method) && SAVES.some((p) => p.test(req.path));

export default function register(app, { errorRoute }) {
  // Who saves: each version records the person whose request saved it.
  app.use((req, _res, next) => (isSave(req) ? savingAs.run({ by: req.identity ?? access.identity(req) }, next) : next()));

  app.get(
    "/api/designer/scenarios/:id/versions",
    errorRoute(async (req) => {
      const scenario = scenarioOf(req);
      const versions = await designer.versions(scenario.id);
      return versions.map((v) => ({ version: v.version, savedAt: v.savedAt, savedBy: v.savedBy ?? null, name: v.definition?.name ?? scenario.name, steps: Array.isArray(v.definition?.steps) ? v.definition.steps.length : 0, trigger: v.definition?.trigger ?? null, current: v.version === scenario.version }));
    }),
  );

  app.get(
    "/api/designer/scenarios/:id/versions/:version",
    errorRoute(async (req) => {
      const scenario = scenarioOf(req);
      const kept = await designer.scenarioVersion(scenario.id, versionOf(req));
      if (!kept) throw notFound(`Version ${req.params.version} of “${scenario.name}” is not kept (the last ${KEEP_VERSIONS} are)`);
      return { version: kept.version, savedAt: kept.savedAt, savedBy: kept.savedBy ?? null, definition: kept.definition };
    }),
  );

  app.post(
    "/api/designer/scenarios/:id/versions/:version/restore",
    errorRoute(async (req) => {
      const identity = req.identity ?? access.identity(req);
      const scenario = scenarioOf(req);
      const n = versionOf(req);
      const kept = await designer.scenarioVersion(scenario.id, n);
      if (!kept) throw notFound(`Version ${n} of “${scenario.name}” is not kept (the last ${KEEP_VERSIONS} are)`);
      const { known, ...definition } = kept.definition ?? {};
      // Checked again as it is saved: a contact or an agent it names may have gone since.
      const { scenario: saved, warnings } = await designer.saveScenario(scenario.id, { ...definition, ...(known?.length ? { knownLabels: known } : {}) }, { by: identity });
      access.audit(identity, { category: "designer", action: `Restored version ${n} of “${saved.name}”`, target: saved.name, detail: `Saved as version ${saved.version}` });
      return { scenario: saved, warnings, restored: n, definition: definitionOf(saved) };
    }),
  );

  // Where a process's trigger stands: { type, text, armed, schedule | events | watch } (null where it has none to show).
  app.get(
    "/api/designer/scenarios/:id/trigger",
    errorRoute((req) => {
      const scenario = scenarioOf(req);
      const t = scenario.trigger ?? { type: "manual" };
      const watch = ["record", "d365"].includes(t.type) ? designerWatch.status(scenario) : null;
      return {
        type: t.type,
        text: triggerText(t, scenario.industry ?? undefined),
        armed: t.type === "clock" || t.type === "event" ? t.armed === true : t.type === "record" ? Boolean(t.record?.armed) : t.type === "d365" ? Boolean(watch?.armed) : null,
        schedule: designerSchedule.status(scenario),
        events: designerEvents.status(scenario),
        watch,
      };
    }),
  );
}
