import { access, addRules } from "../access.js";
import { integrationSetup } from "../integration-setup.js";
import { MODULE } from "../integration-modules.js";
import { SOURCE_SYSTEMS } from "../integration-sources.js";

/**
 * Admin › Integrations, the guided setup of the customer's Dynamics 365 and Microsoft Fabric (server/integration-setup.js):
 * the request to their administrators, the Dynamics 365 modules (switched on or off, where each lives, a test and a
 * readiness check with the app's identity, the request for each), readiness, preparing an environment (never production)
 * and the data sources the Designer's processes and agents read. Global Administrators only, like the connections
 * themselves; changes are audited.
 */

const SETUP = /^\/api\/integrations\/setup(\/[^/]+){0,3}$/;
addRules({
  changing: [["POST PUT DELETE", SETUP, "integrations.manage", "Integrations: the guided Dynamics 365 and Microsoft Fabric setup (modules, readiness, preparing an environment, data sources)"]],
  reads: [[SETUP, "integrations.manage", "Integrations: the guided Dynamics 365 and Microsoft Fabric setup"]],
});

const NAME = { dynamics: "Dynamics 365", fabric: "Microsoft Fabric" };
const SOURCE_KEY = /^ds_[a-z0-9_]{1,17}$/;
const kindOf = (req) => {
  if (!Object.hasOwn(NAME, req.params.kind)) throw Object.assign(new Error("Unknown integration"), { status: 404 });
  return req.params.kind;
};
const keyOf = (req) => {
  if (!SOURCE_KEY.test(req.params.sourceKey)) throw Object.assign(new Error("Data source not found"), { status: 404 });
  return req.params.sourceKey;
};
const moduleOf = (req) => {
  if (!Object.hasOwn(MODULE, req.params.moduleId)) throw Object.assign(new Error("Unknown module"), { status: 404 });
  return req.params.moduleId;
};
const systemOf = (req) => {
  if (!["operations", "businesscentral"].includes(req.params.system)) throw Object.assign(new Error("Unknown system"), { status: 404 });
  return req.params.system;
};
const text = (value, max = 60) => String(value ?? "").slice(0, max);

export default function register(app, { adminRoute, broadcast }) {
  // Every console showing Admin › Integrations follows a preparation as it goes; how it ended is audited (a job's last event).
  integrationSetup.on("job", (job) => {
    broadcast({ type: "integrations.setup", kind: job.kind, target: job.target, status: job.status });
    if (job.status === "running") return;
    access.audit({ kind: "system", name: "Admin › Integrations" }, { category: "integration", action: `${job.status === "done" ? "Prepared" : "Could not fully prepare"} ${job.label} for the app${job.by ? ` (started by ${job.by})` : ""}`, target: NAME[job.kind], detail: job.summary ?? "" });
  });

  app.get("/api/integrations/setup", adminRoute(() => integrationSetup.view()));

  // ---- the Dynamics 365 modules ----
  app.get("/api/integrations/setup/modules", adminRoute(() => integrationSetup.modules()));
  app.put(
    "/api/integrations/setup/modules/:moduleId",
    adminRoute(async (req, identity) => {
      const id = moduleOf(req);
      const view = await integrationSetup.saveModule(id, req.body ?? {}, identity);
      const m = view.modules.find((x) => x.id === id);
      const where = m.home === "dataverse" ? m.host || "no environment" : m.home === "operations" ? view.homes.operations.host || "no environment" : [view.homes.businesscentral.environment, view.homes.businesscentral.companyName].filter(Boolean).join(" · ") || "no environment";
      access.audit(identity, { category: "integration", action: `Saved the Dynamics 365 ${m.name} module: ${m.switched ? "on" : "off"}${m.restart ? " from the next start" : ""}`, target: "Dynamics 365", detail: where });
      broadcast({ type: "integrations.setup", kind: "modules", module: id });
      return view;
    }),
  );
  app.post("/api/integrations/setup/modules/:moduleId/test", adminRoute((req) => integrationSetup.testModule(moduleOf(req), req.body ?? {})));
  app.post("/api/integrations/setup/modules/:moduleId/check", adminRoute((req) => integrationSetup.checkModule(moduleOf(req))));
  app.get("/api/integrations/setup/modules/:moduleId/request", adminRoute((req) => integrationSetup.moduleRequest(moduleOf(req))));
  // The finance and operations environment and legal entity its four apps share.
  app.put(
    "/api/integrations/setup/homes/:home",
    adminRoute(async (req, identity) => {
      const view = await integrationSetup.saveHome(text(req.params.home, 20), req.body ?? {}, identity);
      access.audit(identity, { category: "integration", action: "Saved the finance and operations environment of the Dynamics 365 modules", target: "Dynamics 365", detail: [view.homes.operations.host || "none", view.homes.operations.company && `legal entity ${view.homes.operations.company.toUpperCase()}`].filter(Boolean).join(" · ") });
      broadcast({ type: "integrations.setup", kind: "modules", home: "operations" });
      return view;
    }),
  );

  // ---- 5. data sources for the Designer ----
  app.get("/api/integrations/setup/sources", adminRoute(() => integrationSetup.sources()));
  app.post("/api/integrations/setup/sources/preview", adminRoute((req) => integrationSetup.preview(req.body ?? {})));
  app.post(
    "/api/integrations/setup/sources",
    adminRoute(async (req, identity) => {
      const source = await integrationSetup.addSource(req.body ?? {}, identity);
      access.audit(identity, { category: "integration", action: `Added the data source “${source.name}” for the Designer`, target: SOURCE_SYSTEMS[source.system], detail: `${source.key} · ${source.describe}` });
      return source;
    }),
  );
  app.put(
    "/api/integrations/setup/sources/:sourceKey",
    adminRoute(async (req, identity) => {
      const source = await integrationSetup.updateSource(keyOf(req), req.body ?? {}, identity);
      access.audit(identity, { category: "integration", action: req.body?.refresh === true ? `Read the data source “${source.name}” again` : `Changed the data source “${source.name}”`, target: SOURCE_SYSTEMS[source.system], detail: source.key });
      return source;
    }),
  );
  app.delete(
    "/api/integrations/setup/sources/:sourceKey",
    adminRoute(async (req, identity) => {
      const key = keyOf(req);
      const result = await integrationSetup.removeSource(key);
      access.audit(identity, { category: "integration", action: "Removed a data source of the Designer", target: "Integrations", detail: key });
      return result;
    }),
  );
  // What a data source can read: Dynamics 365 tables and their columns (step 2's environments and the modules'), finance
  // and operations data entities and Business Central API entities with their columns, Fabric tables (read only).
  app.get("/api/integrations/setup/dynamics/tables", adminRoute((req) => integrationSetup.dynamicsTables(text(req.query.target, 40), text(req.query.q))));
  app.get("/api/integrations/setup/dynamics/columns", adminRoute((req) => integrationSetup.dynamicsColumns(text(req.query.target, 40), text(req.query.table, 64))));
  app.get("/api/integrations/setup/erp/:system/entities", adminRoute((req) => integrationSetup.erpEntities(systemOf(req), text(req.query.q))));
  app.get("/api/integrations/setup/erp/:system/columns", adminRoute((req) => integrationSetup.erpColumns(systemOf(req), text(req.query.entity, 100))));
  app.get("/api/integrations/setup/fabric/tables", adminRoute((req) => integrationSetup.fabricTables(text(req.query.target, 20))));

  // ---- 1. the request to the administrator, 3. readiness, 4. preparing ----
  app.get("/api/integrations/setup/:kind/request", adminRoute((req) => integrationSetup.request(kindOf(req))));
  app.post("/api/integrations/setup/:kind/check", adminRoute((req) => integrationSetup.check(kindOf(req), text(req.body?.target, 20))));
  app.post(
    "/api/integrations/setup/:kind/non-production",
    adminRoute(async (req, identity) => {
      const kind = kindOf(req);
      const result = await integrationSetup.confirmNonProduction(kind, text(req.body?.target, 20), identity);
      access.audit(identity, { category: "integration", action: `Confirmed a ${NAME[kind]} ${kind === "dynamics" ? "environment" : "database"} is not production`, target: NAME[kind], detail: result.target });
      return result;
    }),
  );
  app.delete(
    "/api/integrations/setup/:kind/non-production",
    adminRoute(async (req, identity) => {
      const kind = kindOf(req);
      const result = await integrationSetup.withdrawNonProduction(kind, text(req.query.target, 20));
      access.audit(identity, { category: "integration", action: `Withdrew the “not production” confirmation of a ${NAME[kind]} ${kind === "dynamics" ? "environment" : "database"}`, target: NAME[kind], detail: result.target });
      return result;
    }),
  );
  app.get("/api/integrations/setup/:kind/prepare", adminRoute((req) => ({ job: integrationSetup.job(kindOf(req)) })));
  app.post(
    "/api/integrations/setup/:kind/prepare",
    adminRoute(async (req, identity) => {
      const kind = kindOf(req);
      const job = await integrationSetup.prepare(kind, text(req.body?.target, 20), identity);
      access.audit(identity, { category: "integration", action: job.steps.length ? `Started preparing ${job.label} for the app (${NAME[kind]})` : `Checked ${job.label}: nothing to prepare (${NAME[kind]})`, target: NAME[kind], detail: job.steps.map((s) => s.label).slice(0, 12).join(" · ") || "Everything the app can add is there" });
      return { job };
    }),
  );
}
